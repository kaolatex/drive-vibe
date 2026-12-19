import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { BlosmMapConfig } from '../data/maps/blosmConfig';
import type { OsmSpawnPoint } from './OsmMapBuilder';

export interface BuiltBlosmWorld {
  group: THREE.Group;
  spawn: OsmSpawnPoint;
  stats: {
    meshes: number;
    shadowCasters: number;
    shadowReceivers: number;
  };
  dispose: () => void;
}

/**
 * Loads an exported Blender (Blosm) `.glb` map with offline Draco decoding,
 * applies editable alignment transforms (`positionOffset`, `rotation`, `scale`),
 * and applies baseline large-map WebGL optimizations (Frustum Culling, selective shadows).
 */
export class BlosmMapLoader {
  public static async load(
    config: BlosmMapConfig,
    maxAnisotropy = 8,
  ): Promise<BuiltBlosmWorld | null> {
    // Probe file existence first so Vite dev-server's SPA HTML fallback never triggers parse errors
    let arrayBuffer: ArrayBuffer;
    try {
      const response = await fetch(config.modelPath);
      const contentType = response.headers.get('content-type') ?? '';
      if (!response.ok || contentType.includes('text/html')) {
        console.warn(
          `[Drive Vibe · Blosm] Map file not found at "${config.modelPath}".\n` +
            'Place your Blender (Blosm) export at public/models/blosm/bangsaen_blosm.glb, ' +
            'optionally run "npm run optimize:blosm", then switch MAP SOURCE to BLOSM again.',
        );
        return null;
      }
      arrayBuffer = await response.arrayBuffer();
      if (arrayBuffer.byteLength < 64) {
        console.warn(`[Drive Vibe · Blosm] File "${config.modelPath}" appears empty or invalid.`);
        return null;
      }
    } catch (err) {
      console.warn(`[Drive Vibe · Blosm] Failed to fetch "${config.modelPath}":`, err);
      return null;
    }

    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath(config.dracoDecoderPath);

    const gltfLoader = new GLTFLoader();
    gltfLoader.setDRACOLoader(dracoLoader);

    try {
      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        gltfLoader.parse(arrayBuffer, '', resolve, reject);
      });

      const rootGroup = new THREE.Group();
      rootGroup.name = 'BlosmWorldRoot';

      const modelRoot = gltf.scene;
      modelRoot.name = 'BlosmExportScene';
      modelRoot.position.set(
        config.positionOffset[0],
        config.positionOffset[1],
        config.positionOffset[2],
      );
      modelRoot.rotation.set(config.rotation[0], config.rotation[1], config.rotation[2]);
      if (typeof config.scale === 'number') {
        modelRoot.scale.setScalar(config.scale);
      } else {
        modelRoot.scale.set(config.scale[0], config.scale[1], config.scale[2]);
      }

      const anisotropy = Math.min(16, maxAnisotropy);
      const { disableCastKeywords, castShadowKeywords, receiveShadowKeywords, enableCastShadows } =
        config.shadows;

      let meshes = 0;
      let shadowCasters = 0;
      let shadowReceivers = 0;

      const matchesAny = (label: string, keywords: readonly string[]): boolean => {
        for (const kw of keywords) {
          if (label.includes(kw)) return true;
        }
        return false;
      };

      modelRoot.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        meshes++;

        // Always enable frustum culling for large Blosm cityscapes
        obj.frustumCulled = true;

        const nameCombined = `${obj.name} ${obj.parent?.name ?? ''}`.toLowerCase();
        const isDisabledCaster = matchesAny(nameCombined, disableCastKeywords);
        const isExplicitCaster = matchesAny(nameCombined, castShadowKeywords);
        const isRoadOrGroundReceiver = matchesAny(nameCombined, receiveShadowKeywords);

        // Disable castShadow on ground, roads, water, and non-essential meshes
        const shouldCast = enableCastShadows && !isDisabledCaster && isExplicitCaster;
        // Keep receiveShadow enabled on road/ground surfaces (and default true for meshes without names)
        const shouldReceive = isRoadOrGroundReceiver || obj.name === '';

        obj.castShadow = shouldCast;
        obj.receiveShadow = shouldReceive;
        if (shouldCast) shadowCasters++;
        if (shouldReceive) shadowReceivers++;

        if (obj.geometry && !obj.geometry.boundingSphere) {
          obj.geometry.computeBoundingSphere();
        }

        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (mat instanceof THREE.MeshStandardMaterial) {
            if (mat.map) {
              mat.map.anisotropy = anisotropy;
            }
            if (mat.normalMap) {
              mat.normalMap.anisotropy = anisotropy;
            }
            // Keep large exported surfaces from appearing overly glossy
            if (isRoadOrGroundReceiver && !mat.roughnessMap) {
              mat.roughness = Math.max(mat.roughness, 0.78);
            }
          }
        }
      });

      rootGroup.add(modelRoot);

      console.info(
        `[Drive Vibe · Blosm] Loaded "${config.modelPath}" (${meshes} meshes, ` +
          `${shadowCasters} shadow casters, ${shadowReceivers} shadow receivers).`,
      );

      const dispose = (): void => {
        const geometries = new Set<THREE.BufferGeometry>();
        const materials = new Set<THREE.Material>();
        const textures = new Set<THREE.Texture>();

        rootGroup.traverse((obj) => {
          if (!(obj instanceof THREE.Mesh)) return;
          geometries.add(obj.geometry);
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of mats) {
            materials.add(mat);
            for (const value of Object.values(mat)) {
              if (value instanceof THREE.Texture) {
                textures.add(value);
              }
            }
          }
        });

        for (const tex of textures) tex.dispose();
        for (const mat of materials) mat.dispose();
        for (const geo of geometries) geo.dispose();
        rootGroup.clear();
      };

      return {
        group: rootGroup,
        spawn: {
          x: config.spawn.x,
          z: config.spawn.z,
          heading: config.spawn.heading,
          roadName: config.spawn.roadName,
        },
        stats: {
          meshes,
          shadowCasters,
          shadowReceivers,
        },
        dispose,
      };
    } catch (err) {
      console.warn(`[Drive Vibe · Blosm] Failed to parse "${config.modelPath}":`, err);
      return null;
    } finally {
      dracoLoader.dispose();
    }
  }
}
