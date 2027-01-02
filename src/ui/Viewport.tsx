/**
 * 3D viewport: WebGL2 rendering with Three.js, orbit navigation, standard
 * views, display modes, a section plane, labels, legend, picking and image
 * export. The scene is rebuilt after every graph solve; rendering happens on
 * demand (and continuously only while a mode shape or deformation animates).
 */
import { UiIcon, UiName } from './UiIcon';
import { SectionChip } from './SectionPic';
import type { Section } from '../fe/model';
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show, JSX } from 'solid-js';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { project, setSide, selection, setSelection, runTick, openTick, engine, ui, setUi, registry, portsOf, unwrap, download, toast, mutate, addNode, connect } from './store';
import { SceneBuilder, Label, Legend, contourNames } from './scene';
import { previewPlan, PREVIEW_TYPES, firstResult } from './preview';
import { layouts } from './Canvas';
import type { NodeData } from '../core/types';
import { unitSystem } from '../fe/units';
import { fmtNum } from '../core/graph';
import { rampColor } from '../components/geometry';

import { phone } from './phoneMode';

export type ViewName = 'perspective' | 'top' | 'front' | 'right';
/** Handle used by export commands elsewhere in the app. */
export const viewportApi: { png?: () => string; svg?: () => string; fit?: () => void; setView?: (n: ViewName) => void; glb?: () => Promise<ArrayBuffer> } = {};
/** What the view shows, for the phone interface, which draws its own controls over the picture. */
export const [viewInfo, setViewInfo] = createSignal<string[]>([]);
export const [viewShown, setViewShown] = createSignal<ViewName | null>('perspective');
/** Room that the phone's controls take over the picture, in pixels. */
export const viewPad = { top: 56, bottom: 40 };

const NO_TURN = [0], NODE_TURNS = [0, 1, -1, 2, -2, 3, -3].map(k => k * Math.PI / 4);
export function Viewport(): JSX.Element {
  let host!: HTMLDivElement, labelLayer!: HTMLDivElement, triad!: SVGSVGElement;
  const [legend, setLegend] = createSignal<Legend | null>(null);
  /** The cross-sections of the model, drawn beside it: from the front or the side a member shows only its depth. */
  const [beamLine, setBeamLine] = createSignal(false), showShapes = () => ui.shapes === '1' || (ui.shapes === 'auto' && beamLine());
  const [shapes, setShapes] = createSignal<Section[]>([], { equals: (a, b) => a.length === b.length && a.every((s, i) => s === b[i] || (s.name === b[i].name && s.A === b[i].A && s.shape!.outer.length === b[i].shape!.outer.length)) });
  const [info, setInfo] = createSignal<string[]>([]);
  const [viewName, setViewName] = createSignal<ViewName>('perspective');
  /** True after the user has turned a top, front or right view by hand, so that no view button claims to be current. */
  const [turned, setTurned] = createSignal(false);
  const [failed, setFailed] = createSignal('');
  let renderer: THREE.WebGLRenderer, scene: THREE.Scene, persp: THREE.PerspectiveCamera, ortho: THREE.OrthographicCamera, camera: THREE.Camera, controls: OrbitControls;
  let sun: THREE.DirectionalLight, ground: THREE.Mesh;
  let builder: SceneBuilder | null = null, grid: THREE.GridHelper | null = null, labels: Label[] = [], labelEls: HTMLDivElement[] = [];
  let labelSize: { w: number; h: number }[] = [], labelOrder: number[] = [];
  let needsRender = true, raf = 0, firstFit = true;
  // Ambient occlusion runs as a second pass over the picture; it is created the first time it is needed.
  let composer: EffectComposer | null = null, renderPass: RenderPass | null = null, aoPass: GTAOPass | null = null, software = false;
  const aoOn = () => ui.display === 'shaded' && (ui.ao === '1' || (ui.ao === 'auto' && !software && !phone()));      // a phone saves its battery
  const draw = () => {
    if (!aoOn()) { renderer.render(scene, camera); return; }
    if (!composer) {
      const size = renderer.getDrawingBufferSize(new THREE.Vector2());
      composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(size.x, size.y, { samples: 4, type: THREE.HalfFloatType }));
      renderPass = new RenderPass(scene, camera); composer.addPass(renderPass);
      aoPass = new GTAOPass(scene, camera, size.x, size.y); aoPass.output = GTAOPass.OUTPUT.Default;
      aoPass.blendIntensity = 0.8;
      // The solids are flat-shaded and carry no normals of their own, so the normal picture is taken from the surface slopes too.
      const nm = (aoPass as unknown as { normalMaterial: THREE.MeshNormalMaterial }).normalMaterial; nm.flatShading = true; nm.side = THREE.DoubleSide;
      // Lines, overlays and helpers have no place in the depth and normal picture the shading is computed from.
      const hidden: THREE.Object3D[] = [], base = aoPass as unknown as { overrideVisibility(): void; restoreVisibility(): void }, ov = base.overrideVisibility.bind(aoPass), rv = base.restoreVisibility.bind(aoPass);
      base.overrideVisibility = () => { ov(); scene.traverse(o => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (o.visible && ((o as any).isLineSegments2 || (o as any).isLine2 || (o as any).isGridHelper || (m && !Array.isArray(m) && (m.depthTest === false || m.transparent || (m as any).isShadowMaterial)))) { o.visible = false; hidden.push(o); } }); };
      base.restoreVisibility = () => { for (const o of hidden) o.visible = true; hidden.length = 0; rv(); };
      composer.addPass(aoPass); composer.addPass(new OutputPass());
    }
    renderPass!.camera = camera; aoPass!.camera = camera;
    const r = builder && !builder.bounds().isEmpty() ? builder.bounds().getSize(new THREE.Vector3()).length() : 10;
    aoPass!.updateGtaoMaterial({ radius: r * 0.012, distanceExponent: 1.5, thickness: 1.2, scale: 1.1, samples: 12, screenSpaceRadius: false });
    composer.render();
  };
  /** After a zoom to fit, the view keeps following the model as it changes, until the user moves the view. */
  let follow = false;
  const fitted = new THREE.Box3();
  const clipPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);

  const invalidate = () => { needsRender = true; };
  /** Turn the small X, Y, Z axes in the corner with the camera. The axis nearest the eye is drawn last. */
  const drawTriad = () => {
    if (!triad) return;
    const q = camera.quaternion.clone().invert(), len = 17;
    const axes = ['x', 'y', 'z'].map((k, i) => { const v = new THREE.Vector3(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0).applyQuaternion(q); return { k, x: v.x * len, y: -v.y * len, z: v.z }; }).sort((a, b) => a.z - b.z);
    for (const a of axes) {
      const g = triad.querySelector(`[data-axis="${a.k}"]`)!, l = g.querySelector('line')!, t = g.querySelector('text')!, flat = Math.hypot(a.x, a.y) < 4;
      l.setAttribute('x2', a.x.toFixed(1)); l.setAttribute('y2', a.y.toFixed(1));
      t.setAttribute('x', (a.x * 1.42).toFixed(1)); t.setAttribute('y', (a.y * 1.42 + 3.4).toFixed(1));
      (g as SVGGElement).style.opacity = flat ? '0' : '1';        // an axis that points at the eye has no direction to show
      triad.appendChild(g);
    }
  };
  const resize = () => {
    if (!renderer) return;
    const w = Math.max(1, host.clientWidth), h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    composer?.setSize(w, h);
    persp.aspect = w / h; persp.updateProjectionMatrix();
    const half = ortho.userData.half ?? 10;
    ortho.left = -half * w / h; ortho.right = half * w / h; ortho.top = half; ortho.bottom = -half; ortho.updateProjectionMatrix();
    invalidate();
    // While the view still follows the model, a pane that changes shape (a moved divider, a new layout) is fitted again.
    if (follow && Math.abs(w / h - shape) > 0.12 * shape) { shape = w / h; clearTimeout(refit); refit = window.setTimeout(() => { if (follow) fit(); }, 180); }
  };
  let shape = 1, refit = 0;
  // A wide beam is seen from near its end, where its section shows.
  const viewDir = (name: ViewName) => (name === 'top' ? new THREE.Vector3(0, 0, 1) : name === 'front' ? new THREE.Vector3(0, -1, 0) : name === 'right' ? new THREE.Vector3(1, 0, 0) : builder?.wideBeam ? new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 0, 1), builder.beamDir - 0.56).setZ(0.3).normalize() : new THREE.Vector3(1, -1.4, 0.9).normalize());
  /**
   * Zoom so that everything drawn fits the view. The eight corners of the bounding box are tested
   * against the view pyramid, which fits long, flat models (a beam, a bridge) much more tightly than
   * a bounding sphere does. A margin is left for value labels.
   */
  /** How far the toolbar (top), the notes (bottom) and the legend (right) reach into the picture, in pixels. */
  const insets = () => {
    if (phone()) { const scale = host.querySelector('.v-legend') as HTMLElement | null; return { top: viewPad.top, bottom: viewPad.bottom + (scale ? scale.offsetHeight + 8 : 0), side: 0 }; }
    const bars = host.querySelector('.v-bars') as HTMLElement | null, top = bars ? bars.offsetTop + bars.offsetHeight + 8 : 0, info = host.querySelector('.v-info') as HTMLElement | null, lg = host.querySelector('.v-legend') as HTMLElement | null;
    return { top, bottom: info ? info.offsetHeight + 18 : 24, side: lg && host.clientWidth > 760 ? lg.offsetWidth + 14 : 0 };
  };
  let fitInsets = 0;
  const fit = () => {
    if (!builder) return;
    const box = builder.bounds();
    if (box.isEmpty()) box.set(new THREE.Vector3(-5, -5, 0), new THREE.Vector3(5, 5, 5));
    const c = box.getCenter(new THREE.Vector3()), r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.5);
    const name = viewName(), dir = name === 'perspective' ? camera.position.clone().sub(controls.target).normalize() : viewDir(name);
    if (dir.lengthSq() < 1e-9) dir.copy(viewDir('perspective'));
    const right = new THREE.Vector3().crossVectors(name === 'top' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1), dir);
    if (right.lengthSq() < 1e-9) right.set(1, 0, 0);
    right.normalize();
    const up = new THREE.Vector3().crossVectors(dir, right).normalize();
    const w = Math.max(1, host.clientWidth), h = Math.max(1, host.clientHeight), aspect = w / h;
    const tanV = Math.tan((persp.fov * Math.PI / 180) / 2), tanH = tanV * aspect, rel = new THREE.Vector3();
    // Test the drawn points themselves; when there were too many to keep, add the corners of the bounding box.
    const pts = builder.cloud.slice();
    if (pts.length >= 90000 || !pts.length) for (let k = 0; k < 8; k++) pts.push(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z);
    // The toolbar at the top and the notes at the bottom lie over the picture, so the model is fitted into the
    // clear band between them and a little is left at the sides for value labels.
    const { top, bottom, side } = insets();
    fitInsets = top + bottom + side;
    const kv = Math.max(0.45, (h - top - bottom - 40) / h), kh = Math.max(0.5, 0.9 - side / w);
    let dist = 0, halfH = 0;
    // Two passes: the first finds the middle of what is seen from this direction, the second the distance.
    for (let pass = 0; pass < 2; pass++) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      dist = 0; halfH = 0;
      for (let i = 0; i < pts.length; i += 3) {
        rel.set(pts[i], pts[i + 1], pts[i + 2]).sub(c);
        const x = rel.dot(right), y = rel.dot(up), z = rel.dot(dir);
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        dist = Math.max(dist, z + Math.max(Math.abs(x) / (tanH * kh), Math.abs(y) / (tanV * kv))); halfH = Math.max(halfH, Math.abs(y) / kv, Math.abs(x) / (aspect * kh));
      }
      if (pass === 0) c.addScaledVector(right, (x0 + x1) / 2).addScaledVector(up, (y0 + y1) / 2);
    }
    dist = Math.max(dist, r * 0.4); halfH = Math.max(halfH, r * 0.05);
    // Move the middle of the model to the middle of the clear band.
    const perPx = camera === persp ? 2 * dist * tanV / h : 2 * halfH / h;
    c.addScaledVector(up, ((top - bottom) / 2) * perPx).addScaledVector(right, (side / 2) * perPx);
    controls.target.copy(c);
    camera.position.copy(c).addScaledVector(dir, camera === persp ? dist : r * 4);
    ortho.userData.half = halfH; ortho.zoom = 1;
    persp.near = Math.max(dist - r * 2, dist / 500); persp.far = dist + r * 20; ortho.near = -r * 50; ortho.far = r * 50;
    resize(); controls.update(); invalidate();
    follow = true; fitted.copy(builder.bounds()); shape = Math.max(1, host.clientWidth) / Math.max(1, host.clientHeight);
  };
  /** Whether the drawn extent has changed enough since the last fit to be worth fitting again (2 % of its size). */
  const outgrown = (): boolean => {
    if (!builder) return false;
    const b = builder.bounds();
    if (b.isEmpty() || fitted.isEmpty()) return !b.isEmpty();
    const tol = 0.02 * Math.max(fitted.getSize(new THREE.Vector3()).length(), 1e-9);
    return b.min.distanceTo(fitted.min) > tol || b.max.distanceTo(fitted.max) > tol;
  };
  const setView = (name: ViewName) => {
    setViewName(name); setTurned(false);
    const target = controls.target.clone(), d = camera.position.distanceTo(target) || 20;
    camera = name === 'perspective' ? persp : ortho;
    camera.up.set(0, name === 'top' ? 1 : 0, name === 'top' ? 0 : 1);
    camera.position.copy(target).addScaledVector(viewDir(name), d);
    controls.object = camera as any; controls.enableRotate = true;
    fit();
  };

  /**
   * The materials of the last few scenes are kept. The graphics library throws a compiled shader away with the last
   * material that uses it, so without this every step of a dragged slider would compile the same shaders again.
   */
  const kept: THREE.Material[][] = [];
  const retire = (b: SceneBuilder) => { b.disposeShapes(); kept.push(b.materials()); if (kept.length > 6) kept.shift()!.forEach(m => m.dispose()); };
  const rebuild = () => {
    if (!scene) return;
    const u = unitSystem(project.units), sel = new Set(selection()), proj = unwrap(project);
    const next = new SceneBuilder(u, ui.theme === 'dark', ui.display !== 'lines');
    const plan = previewPlan();
    for (const n of project.graph.nodes) {
      const def = registry.get(n.type);
      const st = engine.status(n.id);
      if (!def || n.enabled === false || st.state === 'error') continue;
      const hi = sel.has(n.id);
      if (hi && def.noPreview && def.category !== 'Structure') continue;
      const outs = engine.outputs(n.id), ports = portsOf(n, proj).outputs;
      ports.forEach((p, i) => {
        if (!PREVIEW_TYPES.has(p.type) && p.type !== 'any') return;
        // Only the last stage of a structural chain is drawn (see preview.ts). Selecting one component draws it
        // anyway, highlighted; a larger selection (a box selection, a template just inserted) does not, because
        // that would put the model back on top of its results.
        if (!plan.draws(n.id, i) && !(hi && sel.size === 1 && n.preview !== false)) return;
        const t = outs[i]; if (!t) return;
        let count = 0;
        for (const b of t.branches) for (const item of b.items) { if (count++ > 20000) break; try { next.draw(item, hi && p.type !== 'result' && (item as any)?.k !== 'feview', undefined, n.id); } catch (e) { console.warn('Preview failed', e); } }
      });
    }
    for (const n of project.graph.nodes) if (n.type === 'fe.tendon' && n.enabled !== false && n.preview !== false && engine.status(n.id).state !== 'error') { const c = engine.outputs(n.id)[registry.get(n.type)!.outputs.findIndex(p => p.name === 'Curve')]; if (c) for (const x of c.allItems()) next.tendon(x as any); }
    next.finish();
    if (builder) { scene.remove(builder.group); retire(builder); }
    builder = next; scene.add(next.group);
    labels = next.labels; setLegend(next.legend); setBeamLine(next.oneLine); setShapes([...next.sections.values()].filter(s => !s.shape!.standIn)); setInfo(next.info.filter(Boolean));
    while (labelEls.length < labels.length) { const el = document.createElement('div'); el.style.display = 'none'; labelLayer.appendChild(el); labelEls.push(el); }
    // A label that was not in use stays hidden until the next frame has given it a place; otherwise it would flash in the corner.
    labelEls.forEach((el, i) => { const l = labels[i]; if (l && el.style.display === 'none') el.style.visibility = 'hidden'; el.style.display = l ? '' : 'none'; if (l) { el.className = 'v-label ' + l.cls; el.textContent = l.text; el.style.fontSize = l.size ? `calc(${l.size}px * var(--ts))` : ''; } });
    // Sizes are read once here (after all the text is set) so that placing labels each frame needs no layout work.
    labelSize = labels.map((_, i) => ({ w: labelEls[i].offsetWidth, h: labelEls[i].offsetHeight }));
    labelOrder = labels.map((_, i) => i).sort((a, b) => labels[b].pri - labels[a].pri);
    applyDisplay();
    if (grid) { scene.remove(grid); grid.geometry.dispose(); grid = null; }
    if (ui.grid) {
      const size = Math.pow(10, Math.ceil(Math.log10(Math.max(next.size, 1)))) * 2;
      grid = new THREE.GridHelper(size, 20, ui.theme === 'dark' ? 0x3a4350 : 0xb9c0c9, ui.theme === 'dark' ? 0x252b33 : 0xdfe3e8);
      grid.rotation.x = Math.PI / 2;
      const b = next.bounds(); grid.position.set(0, 0, b.isEmpty() ? 0 : Math.min(0, b.min.z));
      (grid.material as THREE.Material).depthWrite = false;
      scene.add(grid);
    }
    scene.background = new THREE.Color(ui.theme === 'dark' ? 0x171b21 : 0xf3f4f6);
    placeLight();
    if (firstFit && !next.bounds().isEmpty()) {
      firstFit = false;
      // A model that lies in the vertical X-Z plane (a beam, a plane truss or frame) opens in the front view,
      // where its loads and diagrams are seen square-on. Anything else opens in the 3D view, and so does a
      // beam with a wide section such as a double tee, whose shape the front view would hide.
      const b = next.coreBounds(), sz = b.isEmpty() ? new THREE.Vector3() : b.getSize(new THREE.Vector3()), flat = Math.max(sz.x, sz.z) > 0 && sz.y < 1e-6 * Math.max(sz.x, sz.z);
      const want: ViewName = flat && !next.wideBeam ? 'front' : 'perspective';
      if (want !== viewName() || want === 'perspective') setView(want); else fit();
    } else if ((follow || ui.autoFit) && outgrown()) fit();
    // A legend or a longer note that appears with the results takes room too: fit again once it is laid out.
    requestAnimationFrame(() => { if (!follow || !builder) return; const i = insets(); if (Math.abs(i.top + i.bottom + i.side - fitInsets) > 24) fit(); });
    invalidate();
  };
  /** Aim the sun at the model and size its shadow to it; the shadow ground lies just under the lowest point. */
  const placeLight = () => {
    if (!builder || !sun) return;
    const b = builder.bounds();
    if (b.isEmpty()) { ground.visible = false; return; }
    const c = b.getCenter(new THREE.Vector3()), r = Math.max(b.getSize(new THREE.Vector3()).length() / 2, 0.5);
    sun.target.position.copy(c); sun.position.copy(c).add(new THREE.Vector3(0.45, -0.6, 1).normalize().multiplyScalar(r * 3));
    const cam = sun.shadow.camera; cam.left = cam.bottom = -r * 1.5; cam.right = cam.top = r * 1.5; cam.near = r * 0.2; cam.far = r * 6; cam.updateProjectionMatrix();
    ground.scale.set(r * 8, r * 8, 1); ground.position.set(c.x, c.y, b.min.z - r * 0.002);
    ground.visible = ui.display === 'shaded' && ui.shadows;
    renderer.shadowMap.needsUpdate = true;
  };
  const applyDisplay = () => {
    if (!builder) return;
    if (ground) ground.visible = ui.display === 'shaded' && ui.shadows && !builder.bounds().isEmpty();
    if (sun) { sun.castShadow = ui.shadows; renderer.shadowMap.needsUpdate = true; }
    builder.group.traverse(o => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (!m || !o.userData.shaded) return;
      m.wireframe = ui.display === 'wireframe';
      if (ui.display === 'ghosted') { m.transparent = true; m.opacity = 0.3; m.depthWrite = false; } else if (m.userData.baseOpacity !== undefined || ui.display === 'shaded' || ui.display === 'lines') { m.opacity = m.userData.baseOpacity ?? m.opacity; m.transparent = m.opacity < 1; m.depthWrite = m.opacity >= 1; }
      m.userData.baseOpacity ??= m.opacity; m.needsUpdate = true;
    });
    if (ui.sectionOn) {
      const b = builder.bounds(), axis = ui.sectionAxis, lo = b.min[axis], hi = b.max[axis];
      clipPlane.normal.set(axis === 'x' ? -1 : 0, axis === 'y' ? -1 : 0, axis === 'z' ? -1 : 0);
      clipPlane.constant = lo + (hi - lo) * ui.sectionPos;
      renderer.clippingPlanes = [clipPlane]; builder.setCut([axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0], clipPlane.constant);
    } else { renderer.clippingPlanes = []; builder.setCut(null); }
    invalidate();
  };

  onMount(() => {
    try { renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); }
    catch { setFailed('This browser could not start WebGL, so the 3D view is unavailable. The node canvas and the analyses still work.'); return; }
    renderer.debug.checkShaderErrors = import.meta.env.DEV;       // asking for errors makes the page wait for every shader
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    host.prepend(renderer.domElement);
    scene = new THREE.Scene();
    try { const info = renderer.getContext().getExtension('WEBGL_debug_renderer_info'); software = /swiftshader|llvmpipe|software/i.test(String(info ? renderer.getContext().getParameter(info.UNMASKED_RENDERER_WEBGL) : '')); } catch { /* unknown: treat as hardware */ }
    setSoftwareGL(software);
    // Image-based lighting: a neutral studio room, blurred, lights every surface from all around and gives metal something to reflect.
    const pmrem = new THREE.PMREMGenerator(renderer); scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; pmrem.dispose();
    scene.environmentIntensity = 0.55;
    persp = new THREE.PerspectiveCamera(40, 1, 0.05, 5000); persp.up.set(0, 0, 1); persp.position.set(14, -18, 11);
    ortho = new THREE.OrthographicCamera(-10, 10, 10, -10, -1000, 1000); ortho.up.set(0, 0, 1);
    camera = persp;
    scene.add(new THREE.HemisphereLight(0xffffff, 0xa3a9b3, 1.15));
    sun = new THREE.DirectionalLight(0xfff6ea, 2.2); sun.position.set(6, -9, 14); sun.castShadow = true; sun.shadow.mapSize.set(phone() ? 1024 : 2048, phone() ? 1024 : 2048); sun.shadow.bias = -0.0004;
    scene.add(sun); scene.add(sun.target);
    const fill = new THREE.DirectionalLight(0xdfe8ff, 0.45); fill.position.set(-8, 6, 5); scene.add(fill);
    // A ground that only shows shadows: it gives solids a footing without hiding the grid.
    ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.2, depthWrite: false })); ground.renderOrder = -1; ground.receiveShadow = true; ground.visible = false; scene.add(ground);
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    controls = new OrbitControls(persp, renderer.domElement);
    controls.enableDamping = false; controls.screenSpacePanning = true; controls.zoomToCursor = true;
    controls.addEventListener('change', invalidate);
    controls.addEventListener('start', () => { follow = false; });
    controls.addEventListener('end', () => { if (viewName() !== 'perspective') setTurned(camera.position.clone().sub(controls.target).normalize().dot(viewDir(viewName())) < 0.9998); });
    const ro = new ResizeObserver(resize); ro.observe(host);
    const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
    /**
     * Put each label next to its point, pushed outward along its own direction (away from the member for a
     * diagram value, behind the tail of an arrow for a load). Labels are kept inside the view, and where two
     * would overlap only the more important one is shown.
     */
    const placeLabels = () => {
      const w = host.clientWidth, h = host.clientHeight, step = (builder?.size ?? 1) * 0.01, placed: number[][] = [], floor = phone() ? h - viewPad.bottom + 4 : h;   // on a phone the notes lie over the lower edge
      for (const i of labelOrder) {
        const l = labels[i], el = labelEls[i], sz = labelSize[i];
        if (!l || !el) continue;
        tmp.copy(l.p).project(camera);
        let vis = tmp.z < 1 && tmp.z > -1 && Math.abs(tmp.x) < 1.02 && Math.abs(tmp.y) < 1.02 && !(ui.sectionOn && clipPlane.distanceToPoint(l.p) < -1e-6 * (builder?.size ?? 1));
        if (vis) {
          const px = (tmp.x + 1) / 2 * w, py = (1 - tmp.y) / 2 * h;
          let dx = 0, dy = -1;
          if (l.off) { tmp2.copy(l.p).addScaledVector(l.off, step).project(camera); const ex = (tmp2.x - tmp.x) * w / 2, ey = -(tmp2.y - tmp.y) * h / 2, n = Math.hypot(ex, ey); if (n > 0.05) { dx = ex / n; dy = ey / n; } }
          // A node number whose place is taken moves around its node, in steps of 45°, before it gives way.
          vis = false;
          for (const turn of l.cls === 'node' ? NODE_TURNS : NO_TURN) {
            const c = Math.cos(turn), s = Math.sin(turn), ox = dx * c - dy * s, oy = dx * s + dy * c;
            const cx = Math.min(Math.max(px + ox * (sz.w / 2 + 5), sz.w / 2 + 3), w - sz.w / 2 - 3), cy = Math.min(Math.max(py + oy * (sz.h / 2 + 5), sz.h / 2 + 3), floor - sz.h / 2 - 3);
            const r = [cx - sz.w / 2 - 2, cy - sz.h / 2 - 1, cx + sz.w / 2 + 2, cy + sz.h / 2 + 1];
            if (placed.some(q => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1])) continue;
            placed.push(r); el.style.transform = `translate(${(cx - sz.w / 2).toFixed(1)}px, ${(cy - sz.h / 2).toFixed(1)}px)`; vis = true; break;
          }
        }
        el.style.visibility = vis ? '' : 'hidden';
      }
    };
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (builder?.animated) {
        if (builder.frameCount) builder.setFrame(Math.floor(t / builder.frameTime) % builder.frameCount);
        else builder.setFactor(builder.ramp ? Math.min(1, (t % 3600) / 3000) : Math.sin(t / 380));
        needsRender = true;
      }
      if (!needsRender) return;
      needsRender = false;
      draw();
      placeLabels();
      drawTriad();
    };
    raf = requestAnimationFrame(loop);
    // Picking: a click without a drag selects the structural node / element under the cursor.
    let down = { x: 0, y: 0 };
    renderer.domElement.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; host.focus({ preventScroll: true }); });
    renderer.domElement.addEventListener('dblclick', () => fit());
    // Fingers: one turns the 3D view, two zoom and move it. In the flat views one finger moves the picture, so that a
    // plane frame is not tipped over by accident. Two quick taps fit the view, as a double-click does.
    let lastTap = 0;
    renderer.domElement.addEventListener('pointerdown', e => { if (e.pointerType === 'touch') controls.touches.ONE = viewName() === 'perspective' ? THREE.TOUCH.ROTATE : THREE.TOUCH.PAN; }, { capture: true });
    renderer.domElement.addEventListener('pointerup', e => { if (e.pointerType !== 'touch' || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 12) return; if (e.timeStamp - lastTap < 320) { lastTap = 0; fit(); } else lastTap = e.timeStamp; });
    // iPhones take the graphics away from pages in the background: draw everything again when they come back.
    renderer.domElement.addEventListener('webglcontextlost', e => e.preventDefault());
    renderer.domElement.addEventListener('webglcontextrestored', () => { const p = new THREE.PMREMGenerator(renderer); scene.environment = p.fromScene(new RoomEnvironment(), 0.04).texture; p.dispose(); renderer.shadowMap.needsUpdate = true; rebuild(); invalidate(); });
    host.addEventListener('keydown', e => { if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey && !(e.target as HTMLElement).matches('input, select, textarea')) { e.preventDefault(); fit(); } });
    renderer.domElement.addEventListener('pointerup', e => {
      const finger = e.pointerType === 'touch';
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > (finger ? 12 : 4) || !builder) return;
      const r = renderer.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
      ray.params.Line = { threshold: builder.size * (finger ? 0.02 : 0.006) }; ray.params.Points = { threshold: builder.size * (finger ? 0.02 : 0.008) };
      (ray.params as any).Line2 = { threshold: finger ? 22 : 7 };       // thick member lines: distance in screen pixels
      const hits = ray.intersectObjects(builder.pickables, false);
      // Prefer nodes, then line elements, then shells when several are close to the cursor.
      const rank = (h: THREE.Intersection) => (h.object.userData.pick.kind === 'node' ? 0 : h.object.userData.pick.kind === 'beam' ? 1 : 2);
      const hit = hits.sort((a, b) => rank(a) - rank(b) || a.distance - b.distance)[0];
      if (!hit) { setUi('pick', null); return; }
      const pk = hit.object.userData.pick;
      // Members can be hit on their line (one entry per segment) or on their solid (one entry per triangle).
      const index = pk.kind === 'node' ? hit.index ?? 0 : pk.kind === 'beam' && !pk.tri ? pk.ids[(hit.object as any).isLineSegments2 ? hit.faceIndex ?? 0 : Math.floor((hit.index ?? 0) / 2)] : pk.tri[hit.faceIndex ?? 0];
      setUi('pick', { kind: pk.kind, index, nodeId: pk.nodeId }); setSide('inspector');
    });
    viewportApi.png = () => { draw(); return renderer.domElement.toDataURL('image/png'); };
    viewportApi.glb = async () => { const { exportGLB } = await import('./glb'); return exportGLB(builder?.group ?? scene); };
    viewportApi.fit = () => fit(); viewportApi.setView = n => setView(n);
    viewportApi.svg = () => {
      // Vector export of every line object, projected with the current camera.
      const w = host.clientWidth, h = host.clientHeight, parts: string[] = [], p = new THREE.Vector3();
      const X = (q: THREE.Vector3) => ((q.x + 1) / 2 * w).toFixed(1), Y = (q: THREE.Vector3) => ((1 - q.y) / 2 * h).toFixed(1), a = new THREE.Vector3(), b = new THREE.Vector3();
      builder?.group.traverse(o => {
        const any = o as any, mat = any.material as any;
        if (o instanceof THREE.LineSegments || any.isLineSegments2) {
          // Thin lines keep their points in "position"; thick lines keep start and end points of each segment side by side.
          const thick = !!any.isLineSegments2, pos = thick ? null : (o as THREE.LineSegments).geometry.getAttribute('position'), arr = thick ? (any.geometry.getAttribute('instanceStart').data.array as Float32Array) : null, count = thick ? arr!.length / 6 : pos!.count / 2;
          const cols = thick && mat.vertexColors ? (any.geometry.getAttribute('instanceColorStart')?.data.array as Float32Array | undefined) : undefined;
          const paths = new Map<string, string>();
          for (let i = 0; i < count; i++) {
            if (thick) { a.set(arr![6 * i], arr![6 * i + 1], arr![6 * i + 2]); b.set(arr![6 * i + 3], arr![6 * i + 4], arr![6 * i + 5]); } else { a.fromBufferAttribute(pos!, 2 * i); b.fromBufferAttribute(pos!, 2 * i + 1); }
            a.project(camera); b.project(camera);
            if (Math.abs(a.z) > 1 || Math.abs(b.z) > 1) continue;
            const color = cols ? '#' + new THREE.Color(cols[6 * i], cols[6 * i + 1], cols[6 * i + 2]).getHexString() : '#' + (mat.color?.getHexString?.() ?? '333333');
            paths.set(color, (paths.get(color) ?? '') + `M${X(a)},${Y(a)}L${X(b)},${Y(b)}`);
          }
          for (const [color, d] of paths) parts.push(`<path d="${d}" stroke="${color}" fill="none" stroke-width="${thick ? mat.linewidth : 1}" stroke-linecap="round" opacity="${mat.opacity ?? 1}"/>`);
        } else if (o instanceof THREE.Mesh && mat instanceof THREE.MeshBasicMaterial && !o.geometry.index) {
          // Filled force diagrams.
          const pos = o.geometry.getAttribute('position'); let d = '';
          for (let i = 0; i + 2 < pos.count; i += 3) { const q = [0, 1, 2].map(k => p.fromBufferAttribute(pos, i + k).project(camera).clone()); if (q.some(t => Math.abs(t.z) > 1)) continue; d += `M${X(q[0])},${Y(q[0])}L${X(q[1])},${Y(q[1])}L${X(q[2])},${Y(q[2])}Z`; }
          if (d) parts.push(`<path d="${d}" fill="#${mat.color.getHexString()}" fill-opacity="${mat.opacity}" stroke="none"/>`);
        }
      });
      // Labels go where they are on screen (after the overlap rule), so the drawing matches the view.
      const hr = host.getBoundingClientRect();
      labels.forEach((l, i) => { const el = labelEls[i]; if (!el || el.style.visibility === 'hidden' || el.style.display === 'none') return; const r = el.getBoundingClientRect(); parts.push(`<text x="${(r.left - hr.left + r.width / 2).toFixed(1)}" y="${(r.top - hr.top + r.height * 0.75).toFixed(1)}" font-family="sans-serif" font-size="11" text-anchor="middle"${l.cls.includes('strong') ? ' font-weight="bold"' : ''}>${l.text.replace(/[<&>]/g, '')}</text>`); });
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="white"/>${parts.join('')}</svg>`;
    };
    onCleanup(() => { cancelAnimationFrame(raf); ro.disconnect(); controls.dispose(); renderer.dispose(); });
    resize(); rebuild();
  });
  // A newly opened project is fitted to the view once its first results are drawn.
  createEffect(() => { openTick(); firstFit = true; });
  createEffect(() => { runTick(); selection(); void ui.theme; void ui.textScale; void (ui.display === 'lines'); void ui.grid; void project.units; void project.graph.nodes.length; project.graph.nodes.forEach(n => { void n.preview; void n.enabled; }); rebuild(); });
  createEffect(() => { void ui.display; void ui.sectionOn; void ui.sectionAxis; void ui.sectionPos; void ui.shadows; void ui.ao; if (renderer) { applyDisplay(); invalidate(); } });

  createEffect(() => { setViewInfo(info()); setViewShown(turned() ? null : viewName()); });
  const [options, setOptions] = createSignal(false), [softwareGL, setSoftwareGL] = createSignal(false);
  // Video: the canvas is recorded as it is drawn; frames are forced while recording so that nothing is skipped.
  const [recording, setRecording] = createSignal(false);
  let recorder: MediaRecorder | null = null, recTimer = 0;
  const toggleRecording = () => {
    if (recorder) { recorder.stop(); return; }
    const canvas = host.querySelector('canvas');
    if (!canvas || typeof MediaRecorder === 'undefined' || !canvas.captureStream) { toast('This browser cannot record the view.'); return; }
    const chunks: Blob[] = [], type = ['video/webm;codecs=vp9', 'video/webm', 'video/mp4'].find(t => MediaRecorder.isTypeSupported(t)) ?? '';
    try { recorder = new MediaRecorder(canvas.captureStream(30), type ? { mimeType: type, videoBitsPerSecond: 8_000_000 } : undefined); } catch { toast('This browser cannot record the view.'); return; }
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => { clearInterval(recTimer); recorder = null; setRecording(false); const mp4 = type.includes('mp4'); if (chunks.length) download(mp4 ? 'nodal-view.mp4' : 'nodal-view.webm', new Blob(chunks, { type: mp4 ? 'video/mp4' : 'video/webm' }), mp4 ? 'video/mp4' : 'video/webm'); };
    recorder.start(250); setRecording(true); recTimer = window.setInterval(invalidate, 33);
    toast('Recording the 3D view. Open Options and choose "Stop recording" to save the video.', 6000);
  };
  onCleanup(() => { clearInterval(recTimer); if (recorder && recorder.state !== 'inactive') recorder.stop(); });
  const keep = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };
  const closeOptions = (e: PointerEvent) => { if (options() && !(e.target as HTMLElement).closest('.v-menu')) setOptions(false); };
  window.addEventListener('pointerdown', closeOptions); onCleanup(() => window.removeEventListener('pointerdown', closeOptions));
  return (
    <div class="viewport" ref={host} tabIndex={0} aria-label="3D view">
      <div class="v-labels" ref={labelLayer} />
      <Show when={failed()}><div class="empty-state">{failed()}</div></Show>
      <Show when={!phone()}><div class="v-bars">
        <div class="v-row">
          <div class="v-toolbar" role="toolbar" aria-label="3D view">
            <div class="seg"><For each={['perspective', 'top', 'front', 'right'] as ViewName[]}>{n => <button classList={{ on: viewName() === n && !turned() }} aria-pressed={viewName() === n && !turned()} aria-label={`${n[0].toUpperCase() + n.slice(1)} view`} onClick={() => setView(n)}>{n === 'perspective' ? '3D' : n[0].toUpperCase() + n.slice(1)}</button>}</For></div>
            <i class="v-sep" />
            <button class="fit tool" data-tip="Fit|Zoom so that everything fits the view. Shortcut: F, or double-click the background." aria-label="Fit the model to the view" onClick={() => fit()}><UiIcon name="fit" /><span>Fit</span></button>
            <button class="tool" classList={{ on: ui.autoFit }} aria-pressed={ui.autoFit} data-tip="Auto-fit|Fit again whenever the model changes." aria-label="Auto-fit" onClick={() => { const on = !ui.autoFit; setUi('autoFit', on); keep('nodal.autoFit', on ? '1' : '0'); if (on) fit(); }}><UiIcon name="auto" /><span>Auto-fit</span></button>
          </div>
          <div class="v-toolbar">
            <select value={ui.display} data-tip="Display style|Realistic draws members as solids with their cross-sections. Lines draws them as lines." aria-label="Display mode" onChange={e => setUi('display', e.currentTarget.value as 'shaded')}><option value="shaded">Realistic</option><option value="lines">Lines</option><option value="wireframe">Wireframe</option><option value="ghosted">See-through</option></select>
            <div class="v-menu">
              <button class="tool" classList={{ on: options(), rec: recording() }} aria-expanded={options()} aria-haspopup="menu" aria-label="View options" data-tip="Options|Grid, shadows, section plane, saving pictures and video." onClick={() => setOptions(!options())}><UiIcon name="options" /><span>Options</span></button>
              <Show when={options()}><div class="v-pop" role="menu" aria-label="View options">
                <div class="menu-title">Show</div>
                <label><input type="checkbox" checked={ui.grid} onChange={e => setUi('grid', e.currentTarget.checked)} /> Grid</label>
                <label title="Pictures of the cross-sections beside the model"><input type="checkbox" checked={showShapes()} onChange={e => { setUi('shapes', e.currentTarget.checked ? '1' : '0'); keep('nodal.shapes', e.currentTarget.checked ? '1' : '0'); }} /> Cross-sections</label>
                <label title="Shadows on the ground (Realistic display)"><input type="checkbox" checked={ui.shadows} onChange={e => { setUi('shadows', e.currentTarget.checked); keep('nodal.shadows', e.currentTarget.checked ? '1' : '0'); }} /> Shadows</label>
                <label title="Soft shading where surfaces meet (ambient occlusion). Costs some speed on large models."><input type="checkbox" checked={ui.ao === '1' || (ui.ao === 'auto' && !softwareGL())} onChange={e => { const v = e.currentTarget.checked ? '1' : '0'; setUi('ao', v); keep('nodal.ao', v); }} /> Contact shading</label>
                <label><input type="checkbox" checked={ui.sectionOn} onChange={e => setUi('sectionOn', e.currentTarget.checked)} /> Section plane</label>
                <Show when={ui.sectionOn}><div class="row"><select value={ui.sectionAxis} onChange={e => setUi('sectionAxis', e.currentTarget.value as 'x')} aria-label="Section axis"><option value="x">X</option><option value="y">Y</option><option value="z">Z</option></select>
                  <input type="range" min="0" max="1" step="0.005" value={ui.sectionPos} onInput={e => setUi('sectionPos', Number(e.currentTarget.value))} aria-label="Section position" /></div></Show>
                <hr />
                <div class="menu-title">Save</div>
                <button role="menuitem" onClick={() => { setOptions(false); const url = viewportApi.png?.(); if (url) { const a = document.createElement('a'); a.href = url; a.download = 'nodal-view.png'; a.click(); } else toast('The 3D view is not available.'); }}><UiIcon name="image" />Save picture (PNG)</button>
                <button role="menuitem" title="Lines and values as a vector drawing, for papers and slides" onClick={() => { setOptions(false); const svg = viewportApi.svg?.(); if (svg) download('nodal-view.svg', svg, 'image/svg+xml'); }}><UiIcon name="drawing" />Save drawing (SVG)</button>
                <button role="menuitem" title="Record the 3D view while you move sliders, play an animation or turn the view" onClick={() => { setOptions(false); toggleRecording(); }}><UiIcon name="record" />{recording() ? 'Stop and save the video' : 'Record video (WebM)'}</button>
                <button role="menuitem" title="The solids shown here as a binary glTF file, for Blender, Unreal Engine and other renderers" onClick={() => { setOptions(false); void viewportApi.glb?.().then(buf => download('nodal-model.glb', buf, 'model/gltf-binary'), e => toast((e as Error).message, 7000)); }}><UiIcon name="box" />Export glTF (.glb)</button>
              </div></Show>
            </div>
          </div>
        </div>
        <ResultBar />
      </div></Show>
      <Show when={info().length && !phone()}><div class="v-info"><For each={info()}>{l => { const k = l.endsWith(')') ? l.lastIndexOf(' (') : -1; return <div>{k > 0 ? l.slice(0, k) : l}<Show when={k > 0}><span> {l.slice(k + 1)}</span></Show></div>; }}</For></div></Show>
      <Show when={showShapes() && shapes().length > 0 && shapes().length <= (phone() ? 1 : 4)}><div class="v-shapes" aria-label="Cross-sections of the model"><For each={shapes()}>{s => <SectionChip section={s} />}</For></div></Show>
      <Show when={legend()}>{lg => <div class="v-legend" aria-label="Legend"><b>{lg().title}</b>
        <div class="ramp" style={{ '--ramp': [0, 0.25, 0.5, 0.75, 1].map(rampColor).join(', '), background: 'linear-gradient(to top, var(--ramp))' }} />
        <div class="ticks"><For each={[1, 0.75, 0.5, 0.25, 0]}>{t => <span>{fmtNum(lg().min + (lg().max - lg().min) * t, 4)} {lg().unit}</span>}</For></div></div>}</Show>
<div class="v-axes" aria-hidden="true"><svg ref={triad} viewBox="-29 -29 58 58"><For each={['x', 'y', 'z']}>{k => <g data-axis={k} class={'ax-' + k}><line x1="0" y1="0" /><text text-anchor="middle">{k.toUpperCase()}</text></g>}</For></svg><span>{unitSystem(project.units).len.label}</span></div>
    </div>
  );
}

export const DIAGRAMS: [string, string][] = [['none', 'No diagram'], ['N', 'Axial force N'], ['Vz', 'Shear Vz'], ['My', 'Moment My'], ['Vy', 'Shear Vy'], ['Mz', 'Moment Mz'], ['T', 'Torsion T']];
/**
 * Quick result controls in the 3D view. They change the settings of a Result View component (the
 * selected one, or the first one that is shown), so the same choices are also in its inspector.
 * When a result is on screen without a Result View, one button adds and wires it.
 */
export function resultControls() {
  const views = createMemo(() => project.graph.nodes.filter(n => n.type === 'fe.view' && n.enabled !== false));
  const active = createMemo<NodeData | null>(() => { const sel = selection(); return views().find(n => sel.includes(n.id)) ?? views().find(n => n.preview !== false) ?? null; });
  const res = createMemo(() => { runTick(); const n = active(); return n ? firstResult(n.id) : null; });
  /** An analysis component whose result is not wired to any Result View yet. */
  const loose = createMemo(() => { runTick(); if (views().length) return null; const proj = unwrap(project); for (const n of project.graph.nodes) { if (n.enabled === false || !registry.get(n.type)) continue; const out = portsOf(n, proj).outputs.findIndex(p => p.type === 'result'); if (out >= 0 && firstResult(n.id)) return { n, out }; } return null; });
  const set = (k: string, val: unknown) => { const id = active()?.id; if (id) mutate(p => { const x = p.graph.nodes.find(q => q.id === id); if (x) x.state[k] = val; }); };
  const addView = () => { const l = loose(); if (!l) return; const w = layouts().get(l.n.id)?.w ?? 150; const id = addNode('fe.view', l.n.x + w + 60, l.n.y); connect(l.n.id, l.out, id, 0); setSelection([id]); };
  return { views, active, res, loose, set, addView };
}
function ResultBar(): JSX.Element {
  const { views, active, res, loose, set, addView } = resultControls();
  const Tog = (p: { k: string; icon: UiName; label: string; title: string }) => <button class="tool" classList={{ on: !!active()?.state[p.k] }} aria-pressed={!!active()?.state[p.k]} aria-label={p.label} data-tip={`${p.label}|${p.title}`} onClick={() => set(p.k, !active()?.state[p.k])}><UiIcon name={p.k === 'animate' && active()?.state[p.k] ? 'pause' : p.icon} /><span>{p.label}</span></button>;
  return <>
    <Show when={!active() && loose()}><div class="v-toolbar v-results"><button class="hint" data-tip="Result View|Adds a Result View component and connects it to the analysis." onClick={addView}>Show diagrams and results</button></div></Show>
    <Show when={active() && res()}>{r => <div class="v-toolbar v-results" role="toolbar" aria-label="Results">
      <Show when={views().length > 1}><select value={active()!.id} aria-label="Result view" data-tip="Result View|The component that these controls change." onChange={e => setSelection([e.currentTarget.value])}><For each={views()}>{n => <option value={n.id}>{n.label ?? 'Result View'}</option>}</For></select></Show>
      <Show when={r().kind === 'history'}><label class="v-step" title="Time history: 0 is the moment of the peak response, then the stored frames in time order"><span>Frame</span><input type="range" min="0" max={r().cases.length - 1} step="1" value={Math.min(active()!.state.caseIndex ?? 0, r().cases.length - 1)} aria-label="Time history frame" onInput={e => set('caseIndex', Number(e.currentTarget.value))} /><b>{r().cases[Math.min(active()!.state.caseIndex ?? 0, r().cases.length - 1)]?.name}</b></label></Show>
      <Show when={r().kind === 'staged'}><label class="v-step" title="Construction stages: the structure, its loads and results at each stored moment"><span>Stage</span><input type="range" min="0" max={r().cases.length - 1} step="1" value={Math.min(active()!.state.caseIndex ?? 0, r().cases.length - 1)} aria-label="Construction stage" onInput={e => set('caseIndex', Number(e.currentTarget.value))} /><b>{r().cases[Math.min(active()!.state.caseIndex ?? 0, r().cases.length - 1)]?.name}</b></label></Show>
      <Show when={r().kind === 'pushover'}><label class="v-step" title="Pushover step: hinges up to this step are shown"><span>Step</span><input type="range" min="0" max={r().cases.length - 1} step="1" value={Math.min(active()!.state.caseIndex ?? 0, r().cases.length - 1)} aria-label="Pushover step" onInput={e => set('caseIndex', Number(e.currentTarget.value))} /><b>{Math.min(active()!.state.caseIndex ?? 0, r().cases.length - 1)}</b></label></Show>
      <Show when={r().modes.length} fallback={<Show when={r().cases.length > 1 && r().kind !== 'pushover' && r().kind !== 'history' && r().kind !== 'staged'}><select value={active()!.state.caseIndex} aria-label="Load case" data-tip="Load case|The case or combination that is shown." onChange={e => set('caseIndex', Number(e.currentTarget.value))}><For each={r().cases}>{(c, i) => <option value={i()} selected={i() === active()!.state.caseIndex}>{c.name}</option>}</For></select></Show>}>
        <select value={active()!.state.mode} aria-label="Mode" data-tip="Mode|The mode shape that is shown." onChange={e => set('mode', Number(e.currentTarget.value))}><For each={r().modes}>{(m, i) => <option value={i()}>{m.label}</option>}</For></select></Show>
      <Show when={r().model.beams.length && !r().modes.length}><select value={active()!.state.diagram} aria-label="Member diagram" data-tip="Diagram|The internal force drawn along the members." onChange={e => set('diagram', e.currentTarget.value)}><For each={DIAGRAMS}>{([k, name]) => <option value={k}>{name}</option>}</For></select></Show>
      <Show when={r().model.shells.length || r().model.solids?.length}><select value={active()!.state.contour} aria-label="Shell contour" data-tip="Contour|The result colored on the shells and solids." onChange={e => set('contour', e.currentTarget.value)}><option value="none">No contour</option><For each={contourNames(r().model, r())}>{([k, name]) => <option value={k} selected={active()!.state.contour === k}>{name}</option>}</For></select></Show>
      <div class="togs"><Tog k="deformed" icon="deformed" label="Deformed" title="The deflected shape, exaggerated." /><Tog k="loads" icon="loads" label="Loads" title="The loads of this case." /><Tog k="reactions" icon="reactions" label="Reactions" title="The forces and moments at the supports." /><Tog k="values" icon="values" label="Values" title="Numbers next to diagrams, loads and reactions." /><Tog k="nodes" icon="nodes" label="Nodes" title="Node numbers, the same as in the result tables and the step-by-step view." /><Show when={r().model.beams.length}><Tog k="sections" icon="sections" label="Sections" title="Members with their cross-section shapes." /></Show><Tog k="animate" icon="play" label="Animate" title="Play the deformation." /></div>
    </div>}</Show>
  </>;
}
