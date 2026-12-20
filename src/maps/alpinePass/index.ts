import * as THREE from 'three';
import type { LightingPreset } from '../../core/LightingPresets';
import type { OsmMapData } from '../../world/OsmMapBuilder';
import { createAlpineMaterialBundle, type AlpineMaterialBundle } from './AlpineMaterials';
import { buildAlpineValleyLayout, type BuiltValleyLayout } from './AlpineValleyLayout';
import { buildAlpineWorldProps, type BuiltAlpineProps } from './AlpineWorldProps';
import { createAlpineCloudDome, type BuiltCloudDome } from './CloudDome';
import {
  ALPINE_VALLEY_CONFIG,
  type AlpineLobbyPoses,
  type GroundSample,
} from './types';

export type { AlpineLobbyPoses, GroundSample } from './types';
export { ALPINE_ASSETS, ALPINE_VALLEY_CONFIG } from './types';

export interface BuiltAlpinePassWorld {
  readonly group: THREE.Group;
  readonly spawn: { x: number; y: number; z: number; heading: number };
  readonly lobbyPoses: AlpineLobbyPoses;
  readonly roadLengthMeters: number;
  readonly minimapData: OsmMapData;
  readonly stats: {
    roadKm: number;
    pines: number;
    grassTufts: number;
    wildflowers: number;
    chalets: number;
    boulders: number;
  };
  /** Samples exact road/terrain height, normal & guardrail/shoreline boundary clamp. */
  sampleGround: (x: number, z: number, hintY?: number) => GroundSample;
  applyLightingPreset: (preset: LightingPreset) => void;
  update: (dt: number, cameraPos?: THREE.Vector3) => void;
  dispose: () => void;
}

const SWISS_AFTERNOON_SUN_DIR = new THREE.Vector3(68, 86, 54).normalize();

/**
 * Swiss Alpine Pass — Enclosed 4,500m x 4,500m Lauterbrunnen & Oeschinensee Valley:
 * - Crack-free 360° Domain-Warped Ridged Multifractal mountain enclosure (700m - 1,400m peaks)
 * - Smoothly carved 5.6 km Grand Scenic Loop (Lakeshore, Chalet Village, Cliff Hairpins)
 * - 2K Poly Haven PBR 4-Layer Triplanar Anti-Tiling `onBeforeCompile` Terrain Shader
 * - Real-time planar reflective Turquoise Lake & Glacial River (`THREE.Water`)
 * - 3,800+ Multi-Tiered Alpha-Cutout Spruce Pines + 17,500+ 3D Wind-Swaying Grass & Wildflowers
 * - 26 Detailed Multi-Part Swiss Chalets + Wooden Pasture Fences + High Cumulus Cloud Dome
 */
export function buildAlpinePassWorld(
  maxAnisotropy: number,
  initialPreset: LightingPreset,
): BuiltAlpinePassWorld {
  const group = new THREE.Group();
  group.name = 'SwissAlpineValleyWorld';

  const mats: AlpineMaterialBundle = createAlpineMaterialBundle(maxAnisotropy);
  const layout: BuiltValleyLayout = buildAlpineValleyLayout();
  const props: BuiltAlpineProps = buildAlpineWorldProps(layout, mats);
  const cloudDome: BuiltCloudDome = createAlpineCloudDome();

  // 1. Unified 4,500m x 4,500m Terrain Mesh
  const terrainMesh = new THREE.Mesh(layout.terrainGeo, mats.terrainMat);
  terrainMesh.name = 'AlpineValleyTerrain';
  terrainMesh.receiveShadow = true;
  terrainMesh.castShadow = false;
  group.add(terrainMesh);

  // 2. Crowned 2-Lane 2K Asphalt Grand Loop Road
  const roadMesh = new THREE.Mesh(layout.roadMeshGeo, mats.roadMat);
  roadMesh.name = 'AlpineGrandLoopRoad';
  roadMesh.receiveShadow = true;
  roadMesh.castShadow = false;
  group.add(roadMesh);

  // 3. Selective Cliffside Dry-Stone Retaining Walls
  if (layout.retainingWallGeo.attributes.position.count > 0) {
    const wallMesh = new THREE.Mesh(layout.retainingWallGeo, mats.wallMat);
    wallMesh.name = 'AlpineCliffRetainingWalls';
    wallMesh.receiveShadow = true;
    wallMesh.castShadow = false;
    group.add(wallMesh);
  }

  // 4. Turquoise Lake, Forest, 3D Grass/Daisies, Chalet Village & Guardrails
  group.add(props.group);
  group.add(cloudDome.mesh);

  const halfRoad = ALPINE_VALLEY_CONFIG.roadWidth * 0.5;
  const activeSunDir = new THREE.Vector3().copy(SWISS_AFTERNOON_SUN_DIR);
  if (initialPreset.id !== 'day') {
    activeSunDir.set(...initialPreset.sunOffset).normalize();
  }

  let elapsedSec = 0;
  const defaultCamPos = new THREE.Vector3();

  const sampleGround = (x: number, z: number, hintY?: number): GroundSample => {
    const hit = layout.findClosestRoad(x, z, hintY);
    if (!hit) {
      const th = layout.sampleTerrainHeight(x, z);
      const tn = layout.sampleTerrainNormal(x, z);
      return {
        height: Math.max(th, ALPINE_VALLEY_CONFIG.waterLevel + 1.0),
        nx: tn.nx,
        ny: tn.ny,
        nz: tn.nz,
        onRoad: false,
        distanceToRoad: 999,
        signedLateral: 0,
        roadX: x,
        roadY: th,
        roadZ: z,
        roadRx: 1,
        roadRz: 0,
        maxSafeLateral: 20,
      };
    }

    const s = hit.sample;
    // Allow gentle meadow shoulder roaming in village/meadows, tight guardrail corridor on cliff hairpins & lakeshore
    const maxSafeLateral =
      s.zone === 'hairpins' ? halfRoad + 1.2 : s.zone === 'lakeshore' ? halfRoad + 3.2 : halfRoad + 9.5;

    if (hit.distXZ <= halfRoad + 0.65) {
      const nx = -s.rz * s.ty;
      const ny = s.rz * s.tx - s.rx * s.tz;
      const nz = s.rx * s.ty;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      const sign = ny >= 0 ? 1 : -1;
      return {
        height: s.y + 0.06,
        nx: (nx / nLen) * sign,
        ny: (ny / nLen) * sign,
        nz: (nz / nLen) * sign,
        onRoad: true,
        distanceToRoad: hit.distXZ,
        signedLateral: hit.signedLateral,
        roadX: s.x,
        roadY: s.y + 0.06,
        roadZ: s.z,
        roadRx: s.rx,
        roadRz: s.rz,
        maxSafeLateral,
      };
    }

    const terrainY = layout.sampleTerrainHeight(x, z);
    const tn = layout.sampleTerrainNormal(x, z);
    // Smooth blend across road bevel skirt
    const skirtBlend = Math.min(1, Math.max(0, (hit.distXZ - (halfRoad + 0.65)) / 3.5));
    const blendedY = (s.y + 0.06) * (1 - skirtBlend) + terrainY * skirtBlend;

    return {
      height: Math.max(blendedY, ALPINE_VALLEY_CONFIG.waterLevel + 0.8),
      nx: tn.nx,
      ny: tn.ny,
      nz: tn.nz,
      onRoad: false,
      distanceToRoad: hit.distXZ,
      signedLateral: hit.signedLateral,
      roadX: s.x,
      roadY: s.y + 0.06,
      roadZ: s.z,
      roadRx: s.rx,
      roadRz: s.rz,
      maxSafeLateral,
    };
  };

  return {
    group,
    spawn: layout.lobbyPoses.spawn,
    lobbyPoses: layout.lobbyPoses,
    roadLengthMeters: layout.totalRoadLengthMeters,
    minimapData: layout.minimapData,
    stats: {
      roadKm: Math.round((layout.totalRoadLengthMeters / 1000) * 100) / 100,
      ...props.stats,
    },
    sampleGround,
    applyLightingPreset: (preset: LightingPreset) => {
      if (preset.id === 'day') {
        activeSunDir.copy(SWISS_AFTERNOON_SUN_DIR);
      } else {
        activeSunDir.set(...preset.sunOffset).normalize();
      }
      (cloudDome.mesh.material as THREE.ShaderMaterial).uniforms.uSunDir.value.copy(activeSunDir);
    },
    update: (dt: number, cameraPos?: THREE.Vector3) => {
      elapsedSec += dt;
      mats.updateTime(elapsedSec);
      props.updateWater(dt, activeSunDir);
      cloudDome.update(dt, cameraPos ?? defaultCamPos);
    },
    dispose: () => {
      cloudDome.dispose();
      props.dispose();
      layout.terrainGeo.dispose();
      layout.roadMeshGeo.dispose();
      layout.retainingWallGeo.dispose();
      mats.dispose();
    },
  };
}
