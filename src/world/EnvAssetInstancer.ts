import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export type GlbNormalizeMode = 'unitBox' | 'unitHeight';

export interface NormalizedGlbPartInfo {
  readonly partName: string;
  readonly meshName: string;
  readonly materialName: string;
}

export interface NormalizedGlbPart {
  /** Combined identifier (`"${meshName}:${materialName}"` or `meshName`) */
  name: string;
  meshName: string;
  materialName: string;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

export interface LoadNormalizedGlbOptions {
  /** Preserves authored X/Z origin = 0 instead of centering bounding box X/Z (legacy `keepPoleOrigin`) */
  keepPoleOrigin?: boolean;
  /** Preserves authored Y = 0 pivot instead of shifting `-bounds.min.y` (e.g., Chalet with subterranean plinth) */
  preservePivotY?: boolean;
  /** Preserves real-world meter scale (`1.0`) instead of normalizing into a 1m unit box/height */
  keepRealScale?: boolean;
  /** Applies texture anisotropy across loaded maps (clamped to `[1, 8]` for iPad/mobile memory budget) */
  maxTextureAnisotropy?: number;
  /** Optional hook to customize or replace an upgraded sub-part material (e.g., spruce foliage AO/rim shader) */
  materialOverride?: (
    info: NormalizedGlbPartInfo,
    material: THREE.Material,
    geometry: THREE.BufferGeometry,
  ) => THREE.Material;
  /** Optional AbortSignal to cancel in-flight load cleanly on map switch without leaking GPU resources */
  signal?: AbortSignal;
  /** Optional synchronous lifecycle predicate checked after async steps to prevent race-condition leaks */
  isDisposed?: () => boolean;
}

export interface BuildInstancedAssetOptions {
  castShadow?: boolean;
  receiveShadow?: boolean;
  colors?: readonly THREE.Color[];
  /** Optional Three.js camera layer assignment (e.g., `1` for boulders skipped by `THREE.Water` mirror pass) */
  layer?: number;
}

export interface InstancedAssetGroup {
  group: THREE.Group;
  dispose: () => void;
}

const DRACO_DECODER_PATH = '/draco/';
const DRACO_WORKER_LIMIT = 2;

let sharedDracoLoader: DRACOLoader | null = null;
let activeDracoRefCount = 0;

/**
 * Acquires a ref-counted shared `DRACOLoader` so concurrent `.glb` loads (`Promise.all`)
 * share a bounded 2-worker WASM decoder pool on iPad/mobile and never dispose an active
 * decoder mid-parse, while freeing all workers in `finally` once in-flight count hits 0.
 */
function acquireDracoLoader(): DRACOLoader {
  if (!sharedDracoLoader) {
    sharedDracoLoader = new DRACOLoader();
    sharedDracoLoader.setDecoderPath(DRACO_DECODER_PATH);
    sharedDracoLoader.setWorkerLimit(DRACO_WORKER_LIMIT);
  }
  activeDracoRefCount++;
  return sharedDracoLoader;
}

function releaseDracoLoader(): void {
  activeDracoRefCount = Math.max(0, activeDracoRefCount - 1);
  if (activeDracoRefCount === 0 && sharedDracoLoader) {
    sharedDracoLoader.dispose();
    sharedDracoLoader = null;
  }
}

function collectMaterialTextures(mat: THREE.Material, out: Set<THREE.Texture>): void {
  for (const val of Object.values(mat)) {
    if (val instanceof THREE.Texture) {
      out.add(val);
    }
  }
  if ('uniforms' in mat && mat.uniforms && typeof mat.uniforms === 'object') {
    const uniforms = mat.uniforms as Record<string, { value?: unknown }>;
    for (const u of Object.values(uniforms)) {
      if (u && u.value instanceof THREE.Texture) {
        out.add(u.value);
      }
    }
  }
}

/**
 * Safely disposes an array of `NormalizedGlbPart`s (deduplicating shared geometries, materials, and textures).
 */
export function disposeNormalizedGlbParts(parts: readonly NormalizedGlbPart[]): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  for (const part of parts) {
    geometries.add(part.geometry);
    materials.add(part.material);
    collectMaterialTextures(part.material, textures);
  }

  for (const geo of geometries) geo.dispose();
  for (const mat of materials) mat.dispose();
  for (const tex of textures) tex.dispose();
}

function disposeParsedSceneAll(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    geometries.add(obj.geometry);
    const list = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of list) {
      if (!mat) continue;
      materials.add(mat);
      collectMaterialTextures(mat, textures);
    }
  });

  for (const geo of geometries) geo.dispose();
  for (const mat of materials) mat.dispose();
  for (const tex of textures) tex.dispose();
}

/**
 * Splits an indexed or non-indexed `BufferGeometry` with multiple `groups` and material slots
 * into standalone single-material `BufferGeometry` slices so multi-material `.glb` meshes
 * render every material slot accurately via `InstancedMesh`.
 */
function extractMaterialGroupSlices(
  bakedGeo: THREE.BufferGeometry,
  materials: readonly THREE.Material[],
): Array<{ geometry: THREE.BufferGeometry; material: THREE.Material }> {
  if (materials.length === 0) return [];
  if (materials.length === 1 || bakedGeo.groups.length === 0) {
    const matIdx = bakedGeo.groups[0]?.materialIndex ?? 0;
    const chosen = materials[matIdx] ?? materials[0];
    bakedGeo.clearGroups();
    return [{ geometry: bakedGeo, material: chosen }];
  }

  // Group index ranges by resolved material reference so identical material slots merge into 1 draw call
  const rangesByMat = new Map<THREE.Material, Array<{ start: number; count: number }>>();
  for (const grp of bakedGeo.groups) {
    if (grp.count <= 0) continue;
    const mat = materials[grp.materialIndex ?? 0] ?? materials[0];
    let list = rangesByMat.get(mat);
    if (!list) {
      list = [];
      rangesByMat.set(mat, list);
    }
    list.push({ start: grp.start, count: grp.count });
  }

  if (rangesByMat.size <= 1) {
    const onlyMat = rangesByMat.keys().next().value ?? materials[0];
    bakedGeo.clearGroups();
    return [{ geometry: bakedGeo, material: onlyMat }];
  }

  const srcIndex = bakedGeo.getIndex();
  const posAttr = bakedGeo.getAttribute('position');
  const totalCount = srcIndex ? srcIndex.count : posAttr ? posAttr.count : 0;
  const slices: Array<{ geometry: THREE.BufferGeometry; material: THREE.Material }> = [];

  for (const [mat, ranges] of rangesByMat) {
    let indexCount = 0;
    for (const r of ranges) {
      const safeStart = Math.max(0, Math.min(r.start, totalCount));
      const safeEnd = Math.max(safeStart, Math.min(r.start + r.count, totalCount));
      indexCount += safeEnd - safeStart;
    }
    if (indexCount < 3) continue;

    const subGeo = new THREE.BufferGeometry();
    for (const [attrName, attr] of Object.entries(bakedGeo.attributes)) {
      subGeo.setAttribute(attrName, attr.clone());
    }

    const useUint32 = (posAttr?.count ?? 0) > 65535;
    const newIndices = useUint32 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
    let writePtr = 0;

    for (const r of ranges) {
      const safeStart = Math.max(0, Math.min(r.start, totalCount));
      const safeEnd = Math.max(safeStart, Math.min(r.start + r.count, totalCount));
      for (let idx = safeStart; idx < safeEnd; idx++) {
        newIndices[writePtr++] = srcIndex ? srcIndex.getX(idx) : idx;
      }
    }

    subGeo.setIndex(new THREE.BufferAttribute(newIndices, 1));
    subGeo.computeBoundingBox();
    subGeo.computeBoundingSphere();
    slices.push({ geometry: subGeo, material: mat });
  }

  bakedGeo.dispose();
  return slices;
}

/**
 * Loads an external `.glb` environment asset (supporting Draco-compressed meshes via `/draco/`)
 * and bakes each sub-mesh into normalized or metric local space ready for `THREE.InstancedMesh`.
 *
 * Fully backwards-compatible with `loadNormalizedGlbParts(url, mode, keepPoleOrigin)` while
 * supporting `LoadNormalizedGlbOptions` (`preservePivotY`, `keepRealScale`, `maxTextureAnisotropy`,
 * `materialOverride`, `signal`, and `isDisposed`).
 *
 * Returns `null` safely (with zero leaked textures/geometries) if missing, aborted, or invalid.
 */
export async function loadNormalizedGlbParts(
  url: string,
  mode: GlbNormalizeMode,
  keepPoleOriginOrOptions: boolean | LoadNormalizedGlbOptions = false,
  extraOptions?: LoadNormalizedGlbOptions,
): Promise<NormalizedGlbPart[] | null> {
  const opts: LoadNormalizedGlbOptions =
    typeof keepPoleOriginOrOptions === 'boolean'
      ? { ...extraOptions, keepPoleOrigin: extraOptions?.keepPoleOrigin ?? keepPoleOriginOrOptions }
      : { ...keepPoleOriginOrOptions, ...extraOptions };

  const isCancelled = (): boolean => Boolean(opts.signal?.aborted || opts.isDisposed?.());
  if (isCancelled()) return null;

  try {
    const response = await fetch(url, opts.signal ? { signal: opts.signal } : undefined);
    if (!response.ok || isCancelled()) return null;

    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('text/html') || contentType.includes('application/json')) {
      return null;
    }

    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength < 12 || isCancelled()) return null;

    const dracoLoader = acquireDracoLoader();
    let gltf;
    try {
      const gltfLoader = new GLTFLoader();
      gltfLoader.setDRACOLoader(dracoLoader);
      gltf = await gltfLoader.parseAsync(arrayBuffer, '');
    } finally {
      releaseDracoLoader();
    }

    if (isCancelled()) {
      disposeParsedSceneAll(gltf.scene);
      return null;
    }

    gltf.scene.updateMatrixWorld(true);

    const bounds = new THREE.Box3().setFromObject(gltf.scene);
    if (bounds.isEmpty()) {
      disposeParsedSceneAll(gltf.scene);
      return null;
    }

    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    bounds.getSize(size);
    bounds.getCenter(center);

    const safeX = Math.max(size.x, 1e-4);
    const safeY = Math.max(size.y, 1e-4);
    const safeZ = Math.max(size.z, 1e-4);

    const keepPoleOrigin = Boolean(opts.keepPoleOrigin);
    const preservePivotY = Boolean(opts.preservePivotY);
    const keepRealScale = Boolean(opts.keepRealScale);

    const offsetX = keepPoleOrigin ? 0 : -center.x;
    const offsetY = preservePivotY ? 0 : -bounds.min.y;
    const offsetZ = keepPoleOrigin ? 0 : -center.z;

    const sx = keepRealScale ? 1 : mode === 'unitBox' ? 1 / safeX : 1 / safeY;
    const sy = keepRealScale ? 1 : 1 / safeY;
    const sz = keepRealScale ? 1 : mode === 'unitBox' ? 1 / safeZ : 1 / safeY;

    const normMatrix = new THREE.Matrix4()
      .makeScale(sx, sy, sz)
      .multiply(new THREE.Matrix4().makeTranslation(offsetX, offsetY, offsetZ));

    const parts: NormalizedGlbPart[] = [];
    const upgradedMatCache = new Map<THREE.Material, THREE.Material>();
    const allCandidateMats = new Set<THREE.Material>();
    const allSceneTextures = new Set<THREE.Texture>();
    let fallbackIdx = 0;

    gltf.scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;

      const rawMats = (Array.isArray(obj.material) ? obj.material : [obj.material]).filter(
        (m): m is THREE.Material => Boolean(m),
      );
      for (const rm of rawMats) {
        allCandidateMats.add(rm);
        collectMaterialTextures(rm, allSceneTextures);
      }
      if (rawMats.length === 0) return;

      const bakedGeo = obj.geometry.clone();
      const combined = new THREE.Matrix4().multiplyMatrices(normMatrix, obj.matrixWorld);
      bakedGeo.applyMatrix4(combined);
      bakedGeo.computeBoundingBox();
      bakedGeo.computeBoundingSphere();

      const meshName = obj.name || `Mesh_${fallbackIdx++}`;
      const slices = extractMaterialGroupSlices(bakedGeo, rawMats);

      for (const slice of slices) {
        const rawMat = slice.material;
        const materialName = rawMat.name || 'DefaultMaterial';
        const partName = materialName ? `${meshName}:${materialName}` : meshName;

        let litMat = upgradedMatCache.get(rawMat);
        if (!litMat) {
          litMat = upgradeToLitMaterial(rawMat);
          upgradedMatCache.set(rawMat, litMat);
          allCandidateMats.add(litMat);
        }

        let finalMat = litMat;
        if (opts.materialOverride) {
          finalMat = opts.materialOverride(
            { partName, meshName, materialName },
            litMat,
            slice.geometry,
          );
          allCandidateMats.add(finalMat);
        }

        parts.push({
          name: partName,
          meshName,
          materialName,
          geometry: slice.geometry,
          material: finalMat,
        });
      }
    });

    // Dispose original parsed scene geometries (cloned/sliced geometries now live in `parts`)
    gltf.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });

    if (isCancelled() || parts.length === 0) {
      disposeNormalizedGlbParts(parts);
      for (const mat of allCandidateMats) mat.dispose();
      for (const tex of allSceneTextures) tex.dispose();
      return null;
    }

    // Retain only materials & textures actively referenced by final `parts`; dispose any unused originals
    const retainedMats = new Set<THREE.Material>();
    const retainedTextures = new Set<THREE.Texture>();
    const clampedAniso =
      opts.maxTextureAnisotropy !== undefined
        ? Math.max(1, Math.min(8, Math.round(opts.maxTextureAnisotropy)))
        : undefined;

    for (const part of parts) {
      retainedMats.add(part.material);
      collectMaterialTextures(part.material, retainedTextures);
    }

    if (clampedAniso !== undefined) {
      for (const tex of retainedTextures) {
        tex.anisotropy = clampedAniso;
      }
    }

    for (const mat of allCandidateMats) {
      if (!retainedMats.has(mat)) {
        mat.dispose();
      }
    }
    for (const tex of allSceneTextures) {
      if (!retainedTextures.has(tex)) {
        tex.dispose();
      }
    }

    return parts;
  } catch {
    return null;
  }
}

/**
 * Ensures unlit GLB materials (`KHR_materials_unlit` -> MeshBasicMaterial) are upgraded
 * to `MeshStandardMaterial` so instanced trees, rocks, and buildings respond naturally to sunlight & shadows.
 */
function upgradeToLitMaterial(mat: THREE.Material): THREE.Material {
  if (mat instanceof THREE.MeshBasicMaterial) {
    return new THREE.MeshStandardMaterial({
      name: mat.name,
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
  options: BuildInstancedAssetOptions = {},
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
    instanced.name = `${name}_Part${p}_${part.meshName}`;

    if (options.layer !== undefined) {
      instanced.layers.set(options.layer);
    }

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

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    disposeNormalizedGlbParts(parts);
    for (const m of meshes) m.dispose();
    group.clear();
  };

  return { group, dispose };
}
