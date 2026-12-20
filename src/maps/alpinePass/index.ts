import * as THREE from 'three';
import type { LightingPreset } from '../../core/LightingPresets';
import type { OsmMapData } from '../../world/OsmMapBuilder';
import { buildAlpineRoad, type BuiltAlpineRoad } from './AlpineRoad';
import { buildAlpineTerrain, type BuiltAlpineTerrain } from './AlpineTerrain';
import {
  ALPINE_ROAD_CONFIG,
  type AlpineLobbyPoses,
  type GroundSample,
} from './types';

export type { AlpineLobbyPoses, GroundSample } from './types';
export { ALPINE_ASSETS, ALPINE_PALETTE } from './types';

export interface BuiltAlpinePassWorld {
  readonly group: THREE.Group;
  readonly spawn: { x: number; y: number; z: number; heading: number };
  readonly lobbyPoses: AlpineLobbyPoses;
  readonly roadLengthMeters: number;
  readonly minimapData: OsmMapData;
  /** Samples exact driving surface height & upward normal at (x, z), preferring near hintY on switchbacks. */
  sampleGround: (x: number, z: number, hintY?: number) => GroundSample;
  applyLightingPreset: (preset: LightingPreset) => void;
  update: (dt: number) => void;
  dispose: () => void;
}

/**
 * Swiss Alpine Pass (3-Layer Depth Architecture):
 * - Layer 1: Closed-loop CatmullRomCurve3 mountain road with Furka-style hairpins, guardrails, stone walls & chevron markers
 * - Layer 2: Procedural FBM alpine terrain with Road Flattening, height/slope vertex shading & GLB/fallback InstancedMesh props
 * - Layer 3: Alpine HDRI / Crisp blue Sky atmosphere + `#B8D4EA` FogExp2 driven from Scene
 */
export function buildAlpinePassWorld(maxAnisotropy: number): BuiltAlpinePassWorld {
  const group = new THREE.Group();
  group.name = 'SwissAlpinePassWorld';

  const road: BuiltAlpineRoad = buildAlpineRoad(maxAnisotropy);
  const terrain: BuiltAlpineTerrain = buildAlpineTerrain(road);

  group.add(terrain.group);
  group.add(road.group);

  const halfW = ALPINE_ROAD_CONFIG.roadWidth * 0.5;

  const sampleGround = (x: number, z: number, hintY?: number): GroundSample => {
    const closest = road.findClosestSample(x, z, hintY);
    if (closest && closest.distXZ <= halfW + 1.2) {
      const s = closest.sample;
      // Road surface normal derived from forward tangent (tx, ty, tz) & horizontal right (rx, 0, rz)
      // right x forward points upward!
      const nx = -s.rz * s.ty;
      const ny = s.rz * s.tx - s.rx * s.tz;
      const nz = s.rx * s.ty;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      const sign = ny >= 0 ? 1 : -1;
      return {
        height: s.y + 0.08,
        nx: (nx / nLen) * sign,
        ny: (ny / nLen) * sign,
        nz: (nz / nLen) * sign,
        onRoad: true,
        distanceToRoad: closest.distXZ,
      };
    }

    const terrainY = terrain.sampleTerrainHeight(x, z);
    // Slight feather around road edge so driving off-shoulder drops smoothly
    if (closest && closest.distXZ <= halfW + 6.0) {
      const t = (closest.distXZ - (halfW + 1.2)) / 4.8;
      const smooth = t * t * (3 - 2 * t);
      return {
        height: closest.sample.y * (1 - smooth) + terrainY * smooth,
        nx: 0,
        ny: 1,
        nz: 0,
        onRoad: false,
        distanceToRoad: closest.distXZ,
      };
    }

    return {
      height: terrainY,
      nx: 0,
      ny: 1,
      nz: 0,
      onRoad: false,
      distanceToRoad: closest ? closest.distXZ : 999,
    };
  };

  return {
    group,
    spawn: road.lobbyPoses.spawn,
    lobbyPoses: road.lobbyPoses,
    roadLengthMeters: road.totalLengthMeters,
    minimapData: road.toMinimapData(),
    sampleGround,
    applyLightingPreset: () => {
      // Terrain & road respond physically to Scene lights, fog & PMREM sky reflections automatically
    },
    update: () => {
      // Static optimized instanced world — zero per-frame JS overhead
    },
    dispose: () => {
      terrain.dispose();
      road.dispose();
    },
  };
}
