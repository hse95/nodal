/**
 * The solids shown in the 3D view as a binary glTF file (.glb), for Blender, Unreal Engine and other
 * renderers. Loaded only when used.
 */
import * as THREE from 'three';

/**
 * A geometry in the one layout every solid here uses: unindexed triangles with position, normal, a blank
 * texture coordinate and an RGBA color.
 */
function plainGeometry(position: Float32Array, color?: Float32Array, normal?: Float32Array): THREE.BufferGeometry {
  const n = position.length / 3, g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  g.setAttribute('color', new THREE.BufferAttribute(color ?? new Float32Array(n * 4).fill(1), 4));
  if (normal) g.setAttribute('normal', new THREE.BufferAttribute(normal, 3)); else g.computeVertexNormals();
  return g;
}
/** The solids of the scene (members, supports, shells, geometry), without lines, overlays and helpers. */
export function solidsOf(root: THREE.Object3D): THREE.Group {
  const out = new THREE.Group();
  root.updateWorldMatrix(true, true);
  root.traverse(o => {
    const m = o as THREE.Mesh, mat = m.material as THREE.MeshStandardMaterial | undefined;
    if (!m.isMesh || (o as any).isLine2 || (o as any).isLineSegments2 || !mat || Array.isArray(mat)) return;
    if (!o.visible || o.userData.annotation || mat.depthTest === false || (mat as any).isShadowMaterial || (mat as any).isLineMaterial || (mat as any).isShaderMaterial) return;
    for (let p = o.parent; p; p = p.parent) if (!p.visible) return;
    // Every solid is rebuilt with the same plain layout (unindexed position, normal, color), which the
    // glTF writer handles without surprises.
    const src = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry, pos = src.getAttribute('position');
    if (!pos || pos.count < 3) return;
    const n = pos.count - (pos.count % 3), P = new Float32Array(n * 3), Cc = new Float32Array(n * 4).fill(1), col = mat.vertexColors ? src.getAttribute('color') : undefined, nor = mat.flatShading ? undefined : src.getAttribute('normal');
    for (let i = 0; i < n; i++) { P[3 * i] = pos.getX(i); P[3 * i + 1] = pos.getY(i); P[3 * i + 2] = pos.getZ(i); if (col) { Cc[4 * i] = col.getX(i); Cc[4 * i + 1] = col.getY(i); Cc[4 * i + 2] = col.getZ(i); } }
    if (P.some(x => !Number.isFinite(x))) return;
    let N: Float32Array | undefined;
    if (nor && nor.count >= n) { N = new Float32Array(n * 3); for (let i = 0; i < n; i++) { N[3 * i] = nor.getX(i); N[3 * i + 1] = nor.getY(i); N[3 * i + 2] = nor.getZ(i); } }
    const g = plainGeometry(P, Cc, N);
    const std = new THREE.MeshStandardMaterial({ color: (mat.color ?? new THREE.Color(0xffffff)).clone(), vertexColors: true, roughness: mat.roughness ?? 0.7, metalness: mat.metalness ?? 0, side: THREE.DoubleSide, transparent: !!mat.transparent && mat.opacity < 1, opacity: mat.opacity ?? 1 });
    const c = new THREE.Mesh(g, std);
    c.applyMatrix4(o.matrixWorld); c.name = o.name || (o.userData.solid ? 'members' : 'solid');
    out.add(c);
  });
  return out;
}

/** The solids shown in the 3D view as a binary glTF, turned so that Y is up as the format expects. */
export async function exportGLB(root: THREE.Object3D): Promise<ArrayBuffer> {
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
  const solids = solidsOf(root);
  if (!solids.children.length) throw new Error('There are no solids in the 3D view to export. Use the Realistic display, or export the geometry from the File menu.');
  const holder = new THREE.Group(); holder.name = 'Nodal model'; holder.rotation.x = -Math.PI / 2; holder.add(solids);
  const scene = new THREE.Scene(); scene.add(holder);
  return new Promise((resolve, reject) => new GLTFExporter().parse(scene, r => resolve(r as ArrayBuffer), e => reject(e), { binary: true }));
}
