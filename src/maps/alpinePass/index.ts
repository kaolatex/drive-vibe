import * as THREE from 'three';
import type { LightingPreset } from '../../core/LightingPresets';
import type { OsmMapData } from '../../world/OsmMapBuilder';
import { buildAlpineChunk, type BuiltAlpineChunk } from './AlpineChunk';
import { createAlpineSharedAssets, type AlpineSharedAssets } from './AlpineMaterials';
import { createInitialBoundaryState, generateNextChunkRoad } from './BiomeGenerator';
import {
  ALPINE_STREAM_CONFIG,
  type AlpineBiome,
  type AlpineLobbyPoses,
  type ChunkBoundaryState,
  type GroundSample,
} from './types';

export type { AlpineBiome, AlpineLobbyPoses, GroundSample } from './types';
export { ALPINE_ASSETS, ALPINE_STREAM_CONFIG } from './types';

export interface BuiltAlpinePassWorld {
  readonly group: THREE.Group;
  readonly spawn: { x: number; y: number; z: number; heading: number };
  readonly lobbyPoses: AlpineLobbyPoses;
  readonly roadLengthMeters: number;
  readonly minimapData: OsmMapData;
  getCurrentBiome: () => AlpineBiome;
  getActiveChunkCount: () => number;
  /** Samples exact road/terrain surface height & normal near (x, z), preferring hintY on switchbacks. */
  sampleGround: (x: number, z: number, hintY?: number) => GroundSample;
  /** Streams chunks ahead/behind and triggers Floating Origin rebase when far from (0,0,0). */
  updateStreaming: (
    vehiclePos: THREE.Vector3,
    onOriginShift: (dx: number, dy: number, dz: number) => void,
    onMinimapDataChanged: (data: OsmMapData) => void,
  ) => void;
  applyLightingPreset: (preset: LightingPreset) => void;
  update: (dt: number) => void;
  dispose: () => void;
}

/**
 * Endless Procedural Swiss Alpine Pass (3-Layer Depth + Floating Origin Chunk Streamer):
 * - Streams 300 m C1/C2-continuous biome chunks (`valley` -> `hairpin` -> `gorge` -> `summit`)
 * - Active window: 6 chunks ahead, 2 chunks behind (evicted chunks `.dispose()` immediately)
 * - Real Poly Haven PBR maps (`grass_ground`, `cliff_side`, `snow_04`, `asphalt_02`)
 * - Triplanar cliff splatting + alpha-tested multi-tiered spruce pines + displaced PBR boulders
 * - Automatic Floating Origin world rebasing beyond 2,000 m to eliminate WebGL jitter forever
 */
export function buildAlpinePassWorld(
  maxAnisotropy: number,
  initialPreset: LightingPreset,
): BuiltAlpinePassWorld {
  const group = new THREE.Group();
  group.name = 'EndlessSwissAlpinePass';

  const shared: AlpineSharedAssets = createAlpineSharedAssets(maxAnisotropy);
  shared.syncLighting(initialPreset, initialPreset.id === 'day');

  const activeChunks = new Map<number, BuiltAlpineChunk>();
  let nextBoundary: ChunkBoundaryState = createInitialBoundaryState();
  let currentChunkIndex = 0;
  let totalWorldShiftX = 0;
  let totalWorldShiftZ = 0;

  const generateForwardOne = (): BuiltAlpineChunk => {
    const roadChunk = generateNextChunkRoad(nextBoundary);
    const built = buildAlpineChunk(
      roadChunk,
      shared,
      nextBoundary.worldNoiseOffsetX,
      nextBoundary.worldNoiseOffsetZ,
    );
    activeChunks.set(built.chunkIndex, built);
    group.add(built.group);
    nextBoundary = roadChunk.endState;
    return built;
  };

  // Pre-build initial horizon window (chunks 0..6 = ~2.1 km of continuous alpine pass ahead!)
  for (let i = 0; i <= ALPINE_STREAM_CONFIG.chunksAhead; i++) {
    generateForwardOne();
  }

  const buildMinimapData = (): OsmMapData => {
    const sorted = [...activeChunks.values()].sort((a, b) => a.chunkIndex - b.chunkIndex);
    const pts: [number, number][] = [];
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (const chunk of sorted) {
      for (let i = 0; i < chunk.samples.length; i += 2) {
        const s = chunk.samples[i];
        pts.push([s.x, s.z]);
        if (s.x < minX) minX = s.x;
        if (s.x > maxX) maxX = s.x;
        if (s.z < minZ) minZ = s.z;
        if (s.z > maxZ) maxZ = s.z;
      }
    }

    const firstChunk = sorted[0];
    const startSample = firstChunk?.samples[0];

    return {
      meta: {
        name: 'ALPINE PASS · ENDLESS',
        fetchedAt: new Date().toISOString(),
        bounds: {
          minX: Number.isFinite(minX) ? minX : -400,
          maxX: Number.isFinite(maxX) ? maxX : 400,
          minZ: Number.isFinite(minZ) ? minZ : -1200,
          maxZ: Number.isFinite(maxZ) ? maxZ : 200,
        },
        spawn: {
          x: startSample?.x ?? 0,
          z: startSample?.z ?? 0,
          heading: startSample?.heading ?? 0,
          roadName: 'Alpine Pass',
        },
        counts: {
          roads: 1,
          buildings: 0,
          coastlines: 0,
          beaches: 0,
          waters: 0,
        },
      },
      roads: [
        {
          id: 1,
          type: 'motorway',
          name: 'Alpine Pass',
          width: ALPINE_STREAM_CONFIG.roadWidth,
          oneway: false,
          points: pts,
        },
      ],
      buildings: [],
      coastlines: [],
      beaches: [],
      waters: [],
    };
  };

  let cachedMinimapData = buildMinimapData();

  const findNearestAcrossChunks = (
    x: number,
    z: number,
    hintY?: number,
  ): { chunk: BuiltAlpineChunk; sample: BuiltAlpineChunk['samples'][number]; distXZ: number } | null => {
    let bestChunk: BuiltAlpineChunk | null = null;
    let bestSample: BuiltAlpineChunk['samples'][number] | null = null;
    let bestDist = Infinity;

    for (const chunk of activeChunks.values()) {
      const hit = chunk.sampleAt(x, z, hintY);
      if (hit && hit.distXZ < bestDist) {
        bestDist = hit.distXZ;
        bestChunk = chunk;
        bestSample = hit.sample;
      }
    }

    if (!bestChunk || !bestSample) return null;
    return { chunk: bestChunk, sample: bestSample, distXZ: bestDist };
  };

  const halfW = ALPINE_STREAM_CONFIG.roadWidth * 0.5;

  const sampleGround = (x: number, z: number, hintY?: number): GroundSample => {
    const hit = findNearestAcrossChunks(x, z, hintY);
    if (!hit) {
      return { height: 22, nx: 0, ny: 1, nz: 0, onRoad: false, distanceToRoad: 999, biome: 'valley' };
    }

    const s = hit.sample;
    if (hit.distXZ <= halfW + 1.4) {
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
        distanceToRoad: hit.distXZ,
        biome: s.biome,
      };
    }

    return {
      height: s.y + 0.08,
      nx: 0,
      ny: 1,
      nz: 0,
      onRoad: false,
      distanceToRoad: hit.distXZ,
      biome: s.biome,
    };
  };

  const updateStreaming = (
    vehiclePos: THREE.Vector3,
    onOriginShift: (dx: number, dy: number, dz: number) => void,
    onMinimapDataChanged: (data: OsmMapData) => void,
  ): void => {
    let changed = false;

    // 1. Identify which chunk currently contains the player
    const hit = findNearestAcrossChunks(vehiclePos.x, vehiclePos.z, vehiclePos.y);
    if (hit && hit.chunk.chunkIndex !== currentChunkIndex) {
      currentChunkIndex = hit.chunk.chunkIndex;
    }

    // 2. Ensure `chunksAhead` chunks exist ahead of current chunk
    const targetMaxChunk = currentChunkIndex + ALPINE_STREAM_CONFIG.chunksAhead;
    while (nextBoundary.chunkIndex <= targetMaxChunk) {
      generateForwardOne();
      changed = true;
    }

    // 3. Dispose chunks older than `chunksBehind` behind the player (zero memory leak!)
    const minKeepChunk = currentChunkIndex - ALPINE_STREAM_CONFIG.chunksBehind;
    for (const [idx, chunk] of activeChunks) {
      if (idx < minKeepChunk) {
        group.remove(chunk.group);
        chunk.dispose();
        activeChunks.delete(idx);
        changed = true;
      }
    }

    // 4. Floating Origin World Rebasing when vehicle drifts > 2,000 m from (0, 0, 0)
    const horizDist = Math.hypot(vehiclePos.x, vehiclePos.z);
    if (horizDist > ALPINE_STREAM_CONFIG.floatingOriginRadius) {
      const dx = -vehiclePos.x;
      const dy = 0; // Keep elevation absolute so snowline height stays physically consistent!
      const dz = -vehiclePos.z;

      for (const chunk of activeChunks.values()) {
        chunk.shiftBy(dx, dy, dz);
      }

      nextBoundary.x += dx;
      nextBoundary.z += dz;
      nextBoundary.worldNoiseOffsetX -= dx;
      nextBoundary.worldNoiseOffsetZ -= dz;
      totalWorldShiftX -= dx;
      totalWorldShiftZ -= dz;
      shared.addWorldOffset(-dx, -dy, -dz);

      onOriginShift(dx, dy, dz);
      changed = true;
      void totalWorldShiftX;
      void totalWorldShiftZ;
    }

    if (changed) {
      cachedMinimapData = buildMinimapData();
      onMinimapDataChanged(cachedMinimapData);
    }
  };

  // Compute crisp Lobby Hero / Overview / Hairpin poses anchored to Chunks 0..2
  const chunk0 = activeChunks.get(0)!;
  const chunk1 = activeChunks.get(1) ?? chunk0;
  const chunk2 = activeChunks.get(2) ?? chunk1;

  const startS = chunk0.samples[Math.floor(chunk0.samples.length * 0.14)];
  const midS = chunk1.samples[Math.floor(chunk1.samples.length * 0.55)];
  const hairpinFocusS = chunk2.samples[Math.floor(chunk2.samples.length * 0.4)];

  const lobbyPoses: AlpineLobbyPoses = {
    spawn: {
      x: startS.x,
      y: startS.y + 0.08,
      z: startS.z,
      heading: startS.heading,
    },
    showcase: {
      x: startS.x,
      y: startS.y + 0.08,
      z: startS.z,
      heading: startS.heading,
    },
    showcaseLookAt: new THREE.Vector3(midS.x, midS.y + 10, midS.z),
    overviewCenter: new THREE.Vector3(midS.x, midS.y + 20, midS.z),
    hairpinStart: new THREE.Vector3(
      hairpinFocusS.x - hairpinFocusS.rx * 48,
      hairpinFocusS.y + 24,
      hairpinFocusS.z - hairpinFocusS.rz * 48 + 42,
    ),
    hairpinLookAt: new THREE.Vector3(hairpinFocusS.x, hairpinFocusS.y + 3, hairpinFocusS.z),
  };

  return {
    group,
    spawn: lobbyPoses.spawn,
    lobbyPoses,
    roadLengthMeters: (nextBoundary.chunkIndex) * ALPINE_STREAM_CONFIG.chunkLengthMeters,
    get minimapData() {
      return cachedMinimapData;
    },
    getCurrentBiome: () => activeChunks.get(currentChunkIndex)?.biome ?? 'valley',
    getActiveChunkCount: () => activeChunks.size,
    sampleGround,
    updateStreaming,
    applyLightingPreset: (preset: LightingPreset) => {
      shared.syncLighting(preset, preset.id === 'day');
    },
    update: () => {},
    dispose: () => {
      for (const chunk of activeChunks.values()) {
        group.remove(chunk.group);
        chunk.dispose();
      }
      activeChunks.clear();
      shared.dispose();
    },
  };
}
