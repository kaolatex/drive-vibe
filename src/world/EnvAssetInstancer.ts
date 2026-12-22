import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export type GlbNormalizeMode = 'unitBox' | 'unitHeight';

export interface NormalizedGlbPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

export interface InstancedAssetGroup {
  group: THREE.Group;
  dispose: () => void;
}

const loader = new GLTFLoader();

/**
 * Loads an external `.glb` environment asset and bakes each sub-mesh into a
 * normalized local coordinate space (base seated flush on y = 0, centered on X/Z)
 * ready for ultra-low-draw-call `THREE.InstancedMesh` rendering.
 *
 * Returns `null` safely if the file is missing or cannot be parsed.
 */
export async function loadNormalizedGlbParts(
  url: string,
  mode: GlbNormalizeMode,
  keepPoleOrigin = false,
): Promise<NormalizedGlbPart[] | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;

    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('text/html') || contentType.includes('application/json')) {
      return null;
    }

    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength < 12) return null;

    const gltf = await loader.parseAsync(arrayBuffer, '');
    gltf.scene.updateMatrixWorld(true);

    const bounds = new THREE.Box3().setFromObject(gltf.scene);
    if (bounds.isEmpty()) {
      gltf.scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose();
      });
      return null;
    }

    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    bounds.getSize(size);
    bounds.getCenter(center);

    const safeX = Math.max(size.x, 1e-4);
    const safeY = Math.max(size.y, 1e-4);
    const safeZ = Math.max(size.z, 1e-4);

    // Normalization transform: anchor base at y = 0 (and center X/Z unless pole pivot should be kept)
    const offsetX = keepPoleOrigin ? 0 : -center.x;
    const offsetY = -bounds.min.y;
    const offsetZ = keepPoleOrigin ? 0 : -center.z;

    const sx = mode === 'unitBox' ? 1 / safeX : 1 / safeY;
    const sy = 1 / safeY;
    const sz = mode === 'unitBox' ? 1 / safeZ : 1 / safeY;

    const normMatrix = new THREE.Matrix4()
      .makeScale(sx, sy, sz)
      .multiply(new THREE.Matrix4().makeTranslation(offsetX, offsetY, offsetZ));

    const parts: NormalizedGlbPart[] = [];
    const matCache = new Map<THREE.Material, THREE.Material>();
    const replacedBasicMats = new Set<THREE.Material>();

    gltf.scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;

      const bakedGeo = obj.geometry.clone();
      const combined = new THREE.Matrix4().multiplyMatrices(normMatrix, obj.matrixWorld);
      bakedGeo.applyMatrix4(combined);
      bakedGeo.computeBoundingSphere();

      const rawMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      let mat = matCache.get(rawMat);
      if (!mat) {
        mat = upgradeToLitMaterial(rawMat);
        matCache.set(rawMat, mat);
        if (mat !== rawMat) replacedBasicMats.add(rawMat);
      }

      if (Array.isArray(obj.material)) {
        for (let i = 1; i < obj.material.length; i++) {
          const extra = obj.material[i];
          if (extra && extra !== rawMat) extra.dispose();
        }
      }

      parts.push({ geometry: bakedGeo, material: mat });
    });

    for (const oldMat of replacedBasicMats) {
      oldMat.dispose();
    }

    // Dispose original parsed scene geometries (textures are now owned by upgraded materials)
    gltf.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });

    return parts.length > 0 ? parts : null;
  } catch {
    return null;
  }
}

/**
 * Ensures unlit GLB materials (`KHR_materials_unlit` -> MeshBasicMaterial) are upgraded
 * to `MeshStandardMaterial` so instanced palms and props respond naturally to Golden Hour sunlight & shadows.
 */
function upgradeToLitMaterial(mat: THREE.Material): THREE.Material {
  if (mat instanceof THREE.MeshBasicMaterial) {
    return new THREE.MeshStandardMaterial({
      color: mat.color.clone(),
      map: mat.map,
      transparent: mat.transparent,
      opacity: mat.opacity,
      alphaTest: mat.alphaTest,
      side: mat.side,
      roughness: 0.82,
      metalness: 0.04,
    });
  }
  if (mat instanceof THREE.MeshStandardMaterial) {
    // Keep commercial buildings & props matte enough to avoid glare under Golden Hour sun
    mat.roughness = Math.max(mat.roughness, 0.55);
    mat.envMapIntensity = Math.min(mat.envMapIntensity, 0.85);
    return mat;
  }
  return mat;
}

/**
 * Builds one `THREE.InstancedMesh` per normalized `.glb` sub-mesh part for minimum draw calls.
 */
export function buildInstancedAssetGroup(
  name: string,
  parts: readonly NormalizedGlbPart[],
  matrices: readonly THREE.Matrix4[],
  options: {
    castShadow?: boolean;
    receiveShadow?: boolean;
    colors?: readonly THREE.Color[];
  } = {},
): InstancedAssetGroup {
  const group = new THREE.Group();
  group.name = name;

  const count = matrices.length;
  const castShadow = options.castShadow ?? true;
  const receiveShadow = options.receiveShadow ?? true;
  const meshes: THREE.InstancedMesh[] = [];

  for (let p = 0; p < parts.length; p++) {
    const part = parts[p];
    const instanced = new THREE.InstancedMesh(part.geometry, part.material, count);
    instanced.castShadow = castShadow;
    instanced.receiveShadow = receiveShadow;
    instanced.name = `${name}_Part${p}`;

    for (let i = 0; i < count; i++) {
      instanced.setMatrixAt(i, matrices[i]);
      if (options.colors && i < options.colors.length) {
        instanced.setColorAt(i, options.colors[i]);
      }
    }

    instanced.instanceMatrix.needsUpdate = true;
    if (instanced.instanceColor) {
      instanced.instanceColor.needsUpdate = true;
    }

    group.add(instanced);
    meshes.push(instanced);
  }

  const dispose = (): void => {
    const textures = new Set<THREE.Texture>();
    for (const part of parts) {
      for (const val of Object.values(part.material)) {
        if (val instanceof THREE.Texture) {
          textures.add(val);
        }
      }
      part.material.dispose();
      part.geometry.dispose();
    }
    for (const tex of textures) tex.dispose();
    for (const m of meshes) m.dispose();
    group.clear();
  };

  return { group, dispose };
}
