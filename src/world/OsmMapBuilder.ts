import * as THREE from 'three';
import {
  DEFAULT_LIGHTING_PRESET_ID,
  LIGHTING_PRESETS,
  type LightingPreset,
} from '../core/LightingPresets';
import { mountBangsaenRoundaboutLandmark, type BuiltLandmark } from './BangsaenLandmark';
import {
  BangsaenVerticalSlice,
  measurePerpDistToCoast,
  solveBangsaenCoastalBands,
  type BuiltVerticalSlice,
} from './BangsaenVerticalSlice';
import { applyLightingPresetToWater } from './CoastalWaterShader';
import {
  buildInstancedAssetGroup,
  disposeNormalizedGlbParts,
  loadNormalizedGlbParts,
  type InstancedAssetGroup,
  type NormalizedGlbPart,
} from './EnvAssetInstancer';
import { createWorldMaterialSet, type WorldMaterialSet } from './WorldMaterials';

export interface OsmRoad {
  id: number;
  type: string;
  name: string;
  width: number;
  oneway: boolean;
  points: readonly [number, number][];
}

export interface OsmBuilding {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  rotY: number;
  kind?: string;
}

export interface OsmPoi {
  x: number;
  z: number;
  kind: 'amenity' | 'shop' | 'tourism';
  tag: string;
  name: string;
}

export interface OsmZones {
  commercial?: readonly (readonly [number, number][])[];
  leisure?: readonly (readonly [number, number][])[];
}

export interface OsmSpawnPoint {
  x: number;
  z: number;
  heading: number;
  roadName: string;
}

export interface OsmMapMeta {
  name: string;
  fetchedAt: string;
  bounds: {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
  };
  spawn: OsmSpawnPoint;
  counts?: Record<string, number>;
}

export interface OsmMapData {
  meta: OsmMapMeta;
  roads: readonly OsmRoad[];
  buildings: readonly OsmBuilding[];
  pois?: readonly OsmPoi[];
  zones?: OsmZones;
  coastlines: readonly (readonly [number, number][])[];
  beaches: readonly (readonly [number, number][])[];
  waters: readonly (readonly [number, number][])[];
}

export interface BuiltOsmWorld {
  group: THREE.Group;
  spawn: OsmSpawnPoint;
  stats: {
    roads: number;
    buildings: number;
    streetlamps: number;
    palms: number;
    umbrellas: number;
  };
  update: (dt: number) => void;
  applyLightingPreset: (preset: LightingPreset) => void;
  dispose: () => void;
}

interface RibbonBuffers {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
}

interface RoadCoreSegment {
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
  readonly halfWidth: number;
}

interface RoadCoreSpatialIndex {
  readonly cellSize: number;
  readonly buckets: Map<string, RoadCoreSegment[]>;
}

// Subtle Thai coastal building facade tint palette (luminance 0.87–1.00) applied via `InstancedMesh.setColorAt`
// for anti-repetition across procedural shophouse rows at zero extra draw calls
const COASTAL_BUILDING_TINT_PALETTE: readonly number[] = [
  0xffffff, // Clean sunlit plaster
  0xf7efe4, // Warm Bangsaen cream
  0xeee7dc, // Aged stucco sand
  0xe7ecef, // Soft sea-breeze pastel mist
  0xf4eae2, // Subtle coral-blush plaster
  0xeae7df, // Weathered concrete warm grey
  0xf2ecdf, // Pale coastal butter cream
  0xe4ece8, // Faint tropical mint wash
];

const ENV_MODEL_PATHS = {
  palmTree: '/assets/models/env/palm-tree.glb',
  streetLamp: '/assets/models/env/street-lamp.glb',
  beachUmbrella: '/assets/models/env/bangsaen-beach-umbrella.glb',
  thaiShophouse2F: '/assets/models/env/thai-shophouse-2f.glb',
  thaiShophouse3F: '/assets/models/env/thai-shophouse-3f.glb',
  thaiBeachCafe: '/assets/models/env/thai-beach-cafe.glb',
  thaiHotelMidrise: '/assets/models/env/thai-hotel-midrise.glb',
} as const;

// Clean vertical elevation strata (R35 NISMO tires ride flush at y = 0.000, zero Z-fighting!)
const Y_LAND_BASE = -0.10;
const Y_COMMERCIAL_ZONE = -0.088;
const Y_LEISURE_ZONE = -0.082;
const Y_OCEAN = -0.06;
const Y_INLAND_WATER = -0.05;
const Y_BEACH_APRON = -0.036;
const Y_BEACH_POLY = -0.032;
const Y_FOAM = -0.028;
const Y_PROMENADE = -0.024;
const Y_SIDEWALK = -0.022;
const Y_RAISED_SIDEWALK = 0.14;
const Y_SIDEWALK_CURB_BASE = -0.032;

const ROAD_Y_BY_TYPE: Record<string, number> = {
  motorway: 0.0,
  trunk: -0.001,
  primary: -0.002,
  secondary: -0.003,
  tertiary: -0.004,
  motorway_link: -0.005,
  trunk_link: -0.005,
  primary_link: -0.006,
  secondary_link: -0.007,
  tertiary_link: -0.008,
  unclassified: -0.010,
  residential: -0.012,
  living_street: -0.014,
  service: -0.016,
  road: -0.013,
};

// World-space metric UV tile sizes (prevents texture stretching on any OSM road/beach size!)
const ASPHALT_TILE_METERS = 6.0;
const PAVER_TILE_METERS = 3.2;
const SIDEWALK_TILE_METERS = 4.0;
const SAND_TILE_METERS = 14.0;

// Lower Bangsaen / Wonnapha Beachfront interlocking brick paver OSM way IDs
// (Bangsaen Roundabout ring `154464422` & `1320610147` stay asphalt; `694840182` splits at [87.3, -65.4])
const BEACHFRONT_PAVER_ROAD_IDS = new Set([
  154652978, // บางแสนสาย 1 (Lower Bangsaen / Wonnapha Beachfront south of roundabout)
  154464425, // Beachfront corner spur meeting the red-line transition at [87.3, -65.4]
  345489216, // Wonnapha southern beachfront continuation
]);
const ROUNDABOUT_TO_BEACH_SPLIT_ROAD_ID = 694840182;
const ROUNDABOUT_TO_BEACH_SPLIT_INDEX = 2; // Exact junction vertex [87.3, -65.4]

const LAMP_ROAD_TYPES = new Set(['trunk', 'primary', 'secondary', 'tertiary']);
const SIDEWALK_ROAD_TYPES = new Set(['primary', 'secondary', 'tertiary']);
const MAX_STREETLAMP_INSTANCES = 1800;
const MAX_PALM_INSTANCES = 2200;
const MAX_UMBRELLA_INSTANCES = 2400;
const ROAD_GRID_CELL = 5;
const ROAD_CORE_BUCKET_CELL = 16;

/**
 * Pure OSM Base Geometry + External `.glb` Instancing World Builder.
 * - Base map geometry (roads, sidewalks, beach, water, ground) is decoupled from PBR materials (`WorldMaterials.ts`).
 * - Uses strict metric 1:1 UVs with `RepeatWrapping` so asphalt & sand never stretch.
 * - Eliminates procedural primitive props: instantiates external `.glb` assets (`palm-tree.glb`,
 *   `street-lamp.glb`, `bangsaen-beach-umbrella.glb`, and external building `.glb` slots) via `InstancedMesh`
 *   with randomized Y rotation, organic scale variation (0.85–1.25), and exact ground-flush Y seating.
 */
export class OsmMapBuilder {
  public static build(
    data: OsmMapData,
    maxAnisotropy = 8,
    initialPreset: LightingPreset = LIGHTING_PRESETS[DEFAULT_LIGHTING_PRESET_ID],
  ): BuiltOsmWorld {
    const group = new THREE.Group();
    group.name = `OsmWorld_${data.meta.name}`;

    const geometries: THREE.BufferGeometry[] = [];
    const extraMaterials: THREE.Material[] = [];
    const extraTextures: THREE.Texture[] = [];
    const managedInstancedGroups = new Set<InstancedAssetGroup>();
    const lampEmissiveMaterials: THREE.MeshStandardMaterial[] = [];
    let currentPreset = initialPreset;
    let disposed = false;
    const abortCtrl = new AbortController();

    // Decoupled PBR Material & Texture Factory (Poly Haven 1K PBR + Procedural Fallback)
    const matSet: WorldMaterialSet = createWorldMaterialSet(maxAnisotropy, initialPreset);

    const mountExternalGlbInstances = (
      name: string,
      glbUrl: string,
      normalizeMode: 'unitBox' | 'unitHeight',
      keepOriginXZ: boolean,
      matrices: THREE.Matrix4[],
      options: {
        castShadow?: boolean;
        receiveShadow?: boolean;
        preservePivotY?: boolean;
        keepRealScale?: boolean;
        colors?: readonly THREE.Color[];
        onPartsLoaded?: (parts: NormalizedGlbPart[]) => void;
        onMounted?: () => void;
      } = {},
    ): void => {
      if (matrices.length === 0) return;

      void loadNormalizedGlbParts(glbUrl, normalizeMode, {
        keepPoleOrigin: keepOriginXZ,
        preservePivotY: options.preservePivotY,
        keepRealScale: options.keepRealScale,
        maxTextureAnisotropy: Math.min(8, maxAnisotropy),
        signal: abortCtrl.signal,
        isDisposed: () => disposed,
      }).then((parts) => {
        if (!parts || parts.length === 0) return;
        if (disposed) {
          disposeNormalizedGlbParts(parts);
          return;
        }

        options.onPartsLoaded?.(parts);
        const instGroup = buildInstancedAssetGroup(name, parts, matrices, {
          castShadow: options.castShadow,
          receiveShadow: options.receiveShadow,
          colors: options.colors,
        });
        managedInstancedGroups.add(instGroup);
        group.add(instGroup.group);
        options.onMounted?.();
      });
    };

    // Precompute clipped N -> S Bangsaen coastline, roundabout center, smoothed major roads & road clearance grids
    const localCoast = this.extractLocalCoastline(data);
    const roundabout = this.detectBangsaenRoundabout(data);
    const smoothedRoads = this.smoothMajorRoadNetwork(data.roads);
    const roadClearance = this.buildRoadClearanceGrid(smoothedRoads);
    const roadCoreGrid = this.buildRoadCoreGrid(smoothedRoads);

    // 1. Base Urban Ground Plane (matte concrete/coastal grass PBR)
    const landGeo = new THREE.PlaneGeometry(12000, 12000);
    landGeo.rotateX(-Math.PI / 2);
    const landMesh = new THREE.Mesh(landGeo, matSet.urbanGround);
    landMesh.position.y = Y_LAND_BASE;
    landMesh.receiveShadow = true;
    landMesh.name = 'OsmLandBase';
    group.add(landMesh);
    geometries.push(landGeo);

    // 2. Ocean Water (GLSL Fresnel + FogExp2), Feathered Foam, Bright Bangsaen Sand & Inland Water
    this.buildWaterAndBeachGeometry(data, localCoast, matSet, group, geometries);

    // 2B. OSM Commercial / Retail Plazas & Leisure Parks
    this.buildLanduseZonesGeometry(data.zones, matSet, group, geometries);

    // 3. Smooth Roads (Asphalt + Lower Bangsaen Brick Pavers), Raised 3D Sidewalks (+0.14m), Promenade & Markings
    this.buildRoadsAndSidewalksGeometry(
      smoothedRoads,
      roundabout,
      matSet,
      group,
      geometries,
      extraMaterials,
      extraTextures,
      maxAnisotropy,
    );

    // 4. Cohesive Coastal Shophouses (Hero Zone 3D Modular Thai Kit GLBs + 8-Style Background City)
    const buildingCount = this.buildCoastalBuildingsAndRoadsideFill(
      data.buildings,
      data.pois ?? [],
      smoothedRoads,
      localCoast,
      roundabout,
      roadCoreGrid,
      matSet,
      group,
      geometries,
      mountExternalGlbInstances,
    );

    // 5. External `street-lamp.glb` InstancedMesh aligned to real OSM highways & raised sidewalks
    const lampCount = this.buildStreetlampInstances(
      smoothedRoads,
      localCoast,
      roundabout,
      roadCoreGrid,
      mountExternalGlbInstances,
      (mat) => {
        mat.emissiveIntensity = currentPreset.streetLampEmissiveIntensity;
        mat.toneMapped = false;
        lampEmissiveMaterials.push(mat);
      },
    );

    // 6. External `palm-tree.glb` InstancedMesh clusters along Upper & Lower Bangsaen / Wonnapha
    const palmCount = this.buildCoastalPalmInstances(
      localCoast,
      smoothedRoads,
      roadClearance,
      mountExternalGlbInstances,
    );

    // 7. External `bangsaen-beach-umbrella.glb` InstancedMesh vendor clusters along the beach
    const umbrellaCount = this.buildBeachUmbrellaInstances(
      localCoast,
      smoothedRoads,
      roadClearance,
      mountExternalGlbInstances,
    );

    // 8. Hero Landmark: Bangsaen Roundabout Monument (via shared Draco EnvAssetInstancer)
    let landmark: BuiltLandmark | null = null;
    if (roundabout) {
      landmark = mountBangsaenRoundaboutLandmark(
        roundabout.x,
        roundabout.z,
        roundabout.facingAngle,
      );
      group.add(landmark.group);
    }

    // 9. Bangsaen Spatial Layout Rev.3 3D Vertical Slice
    //    (Blue pedestrian walk + grounded Som Tum stalls, Wonnapha seawall + granite rocks, open parking plazas, Thai signs)
    const verticalSlice: BuiltVerticalSlice | null = BangsaenVerticalSlice.build(
      smoothedRoads,
      localCoast,
      roundabout,
      maxAnisotropy,
    );
    if (verticalSlice) {
      group.add(verticalSlice.group);
    }

    const update = (dt: number): void => {
      matSet.water.uniforms.uTime.value += dt;
    };

    const applyLightingPreset = (preset: LightingPreset): void => {
      currentPreset = preset;
      applyLightingPresetToWater(matSet.water, preset);
      for (const lampMat of lampEmissiveMaterials) {
        lampMat.emissiveIntensity = preset.streetLampEmissiveIntensity;
      }
    };

    const dispose = (): void => {
      disposed = true;
      abortCtrl.abort();
      landmark?.dispose();
      verticalSlice?.dispose();
      for (const instGroup of managedInstancedGroups) {
        group.remove(instGroup.group);
        instGroup.dispose();
      }
      managedInstancedGroups.clear();
      group.traverse((obj) => {
        if (obj instanceof THREE.InstancedMesh) {
          obj.dispose();
        }
      });
      lampEmissiveMaterials.length = 0;
      for (const tex of extraTextures) tex.dispose();
      for (const mat of extraMaterials) mat.dispose();
      for (const geo of geometries) geo.dispose();
      matSet.dispose();
      group.clear();
    };

    return {
      group,
      spawn: data.meta.spawn,
      stats: {
        roads: data.roads.length,
        buildings: buildingCount,
        streetlamps: lampCount,
        palms: palmCount,
        umbrellas: umbrellaCount,
      },
      update,
      applyLightingPreset,
      dispose,
    };
  }

  private static detectBangsaenRoundabout(
    data: OsmMapData,
  ): { x: number; z: number; facingAngle: number } | null {
    const ringWays = data.roads.filter(
      (r) =>
        r.type === 'secondary' &&
        r.oneway &&
        r.name === '' &&
        r.points.length >= 5 &&
        r.points.some((p) => Math.hypot(p[0] - 130, p[1] + 70) < 40),
    );

    if (ringWays.length > 0) {
      const pts = ringWays.flatMap((r) => r.points);
      let sumX = 0;
      let sumZ = 0;
      for (const p of pts) {
        sumX += p[0];
        sumZ += p[1];
      }
      return {
        x: sumX / pts.length,
        z: sumZ / pts.length,
        facingAngle: Math.atan2(1.0, -0.34),
      };
    }

    const b = data.meta.bounds;
    if (130.27 >= b.minX && 130.27 <= b.maxX && -69.97 >= b.minZ && -69.97 <= b.maxZ) {
      return { x: 130.27, z: -69.97, facingAngle: Math.atan2(1.0, -0.34) };
    }
    return null;
  }

  /**
   * Chaikin corner-cutting curve smoother preserving endpoints so T/Y junctions never crack.
   * Turns angular OSM polygon segments on major highways, beachfront sweeps & roundabout rings
   * into smooth GTA-style drivable curves.
   */
  private static smoothPolylinePoints(
    points: readonly [number, number][],
    iterations: number,
  ): [number, number][] {
    if (points.length < 3 || iterations <= 0) {
      return points.map((p) => [p[0], p[1]]);
    }
    let current: [number, number][] = points.map((p) => [p[0], p[1]]);
    for (let it = 0; it < iterations; it++) {
      const next: [number, number][] = [[current[0][0], current[0][1]]];
      for (let i = 0; i < current.length - 1; i++) {
        const a = current[i];
        const b = current[i + 1];
        const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (segLen < 2.2) {
          if (i > 0) next.push([a[0], a[1]]);
          continue;
        }
        if (i === 0) {
          next.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
        } else if (i === current.length - 2) {
          next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
        } else {
          next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
          next.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
        }
      }
      const last = current[current.length - 1];
      next.push([last[0], last[1]]);
      current = next;
    }
    return current;
  }

  private static smoothMajorRoadNetwork(roads: readonly OsmRoad[]): OsmRoad[] {
    return roads.map((road) => {
      if (road.points.length < 3) return road;
      // Preserve exact split junction vertex on `694840182` (`ROUNDABOUT_TO_BEACH_SPLIT_INDEX`)
      if (road.id === ROUNDABOUT_TO_BEACH_SPLIT_ROAD_ID) return road;
      const isRoundaboutRing = road.id === 154464422 || road.id === 1320610147;
      const isMajor =
        isRoundaboutRing ||
        road.id === 154652978 ||
        road.id === 36817678 ||
        road.id === 154463462 ||
        road.id === 472743062 ||
        road.type === 'trunk' ||
        road.type === 'primary' ||
        road.type === 'secondary' ||
        road.type === 'tertiary';
      if (!isMajor) return road;
      const iters = isRoundaboutRing ? 2 : 1;
      return {
        ...road,
        points: this.smoothPolylinePoints(road.points, iters),
      };
    });
  }

  private static isInsideRoundaboutParkingOpenZone(
    x: number,
    z: number,
    roundabout: { x: number; z: number } | null,
  ): boolean {
    if (roundabout && Math.hypot(x - roundabout.x, z - roundabout.z) < 35.0) return true;
    return (
      (x >= 84 && x <= 170 && z >= -64 && z <= 34) || // Block S wide-open South lot & driveways
      (x >= 152 && x <= 208 && z >= -86 && z <= -34) || // Block E east storefront lot & driveways
      (x >= 92 && x <= 210 && z >= -152 && z <= -90) // Block N north-east parking lot & driveways
    );
  }

  private static extractLocalCoastline(data: OsmMapData): [number, number][] {
    if (data.coastlines.length === 0) return [];

    let mainCoast = data.coastlines[0];
    for (const c of data.coastlines) {
      if (c.length > mainCoast.length) mainCoast = c;
    }
    if (mainCoast.length < 2) return [];

    const minClipZ = data.meta.bounds.minZ - 1200;
    const maxClipZ = data.meta.bounds.maxZ + 1200;
    const minClipX = data.meta.bounds.minX - 1500;
    const maxClipX = data.meta.bounds.maxX + 1500;

    let local = mainCoast.filter(
      ([x, z]) => x >= minClipX && x <= maxClipX && z >= minClipZ && z <= maxClipZ,
    );
    if (local.length < 2) local = mainCoast.slice();

    return local[0][1] <= local[local.length - 1][1]
      ? local.map((p) => [p[0], p[1]])
      : local.slice().reverse().map((p) => [p[0], p[1]]);
  }

  private static sampleCoastXAtZ(coast: readonly [number, number][], z: number): number {
    if (coast.length === 0) return -Infinity;
    if (z <= coast[0][1]) return coast[0][0];
    const last = coast[coast.length - 1];
    if (z >= last[1]) return last[0];

    let bestX = coast[0][0];
    let bestDz = Infinity;
    for (let i = 0; i < coast.length - 1; i++) {
      const a = coast[i];
      const b = coast[i + 1];
      const minZ = Math.min(a[1], b[1]);
      const maxZ = Math.max(a[1], b[1]);
      if (z >= minZ && z <= maxZ) {
        const span = b[1] - a[1];
        const t = Math.abs(span) > 1e-4 ? (z - a[1]) / span : 0;
        return a[0] + (b[0] - a[0]) * t;
      }
      const dz = Math.abs(a[1] - z);
      if (dz < bestDz) {
        bestDz = dz;
        bestX = a[0];
      }
    }
    return bestX;
  }

  private static buildRoadClearanceGrid(roads: readonly OsmRoad[]): Set<string> {
    const blocked = new Set<string>();

    for (const road of roads) {
      if (road.points.length < 2) continue;
      const padRadius = road.width * 0.5 + 1.8;
      const cellPad = Math.ceil(padRadius / ROAD_GRID_CELL);

      for (let i = 0; i < road.points.length - 1; i++) {
        const a = road.points[i];
        const b = road.points[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        const steps = Math.max(1, Math.ceil(len / ROAD_GRID_CELL));

        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const cx = Math.round((a[0] + dx * t) / ROAD_GRID_CELL);
          const cz = Math.round((a[1] + dz * t) / ROAD_GRID_CELL);
          for (let ox = -cellPad; ox <= cellPad; ox++) {
            for (let oz = -cellPad; oz <= cellPad; oz++) {
              blocked.add(`${cx + ox},${cz + oz}`);
            }
          }
        }
      }
    }

    return blocked;
  }

  private static isPointOnRoad(grid: Set<string>, x: number, z: number): boolean {
    return grid.has(`${Math.round(x / ROAD_GRID_CELL)},${Math.round(z / ROAD_GRID_CELL)}`);
  }

  private static buildRoadCoreGrid(roads: readonly OsmRoad[]): RoadCoreSpatialIndex {
    const cellSize = ROAD_CORE_BUCKET_CELL;
    const buckets = new Map<string, RoadCoreSegment[]>();
    // Conservative query margin padded into bucket AABBs so single-cell lookup covers any extraMargin <= 2.0 m
    const indexMargin = 2.0;

    for (const road of roads) {
      if (road.points.length < 2) continue;
      const halfWidth = Math.max(road.width * 0.5, 2.0);
      const pad = halfWidth + indexMargin;

      for (let i = 0; i < road.points.length - 1; i++) {
        const a = road.points[i];
        const b = road.points[i + 1];
        const seg: RoadCoreSegment = {
          ax: a[0],
          az: a[1],
          bx: b[0],
          bz: b[1],
          halfWidth,
        };

        const minCx = Math.floor((Math.min(a[0], b[0]) - pad) / cellSize);
        const maxCx = Math.floor((Math.max(a[0], b[0]) + pad) / cellSize);
        const minCz = Math.floor((Math.min(a[1], b[1]) - pad) / cellSize);
        const maxCz = Math.floor((Math.max(a[1], b[1]) + pad) / cellSize);

        for (let cx = minCx; cx <= maxCx; cx++) {
          for (let cz = minCz; cz <= maxCz; cz++) {
            const key = `${cx},${cz}`;
            let list = buckets.get(key);
            if (!list) {
              list = [];
              buckets.set(key, list);
            }
            list.push(seg);
          }
        }
      }
    }

    return { cellSize, buckets };
  }

  /**
   * Exact perpendicular Euclidean distance check against all OSM road carriageway segments
   * in the spatial bucket. Prevents coarse-grid sidewalk bleed (which previously culled 96%
   * of streetlamps) while keeping carriageways, intersections, and roundabouts 100% clear.
   */
  private static isPointOnRoadCore(
    index: RoadCoreSpatialIndex,
    x: number,
    z: number,
    extraMargin = 0.15,
  ): boolean {
    const cx = Math.floor(x / index.cellSize);
    const cz = Math.floor(z / index.cellSize);
    const segments = index.buckets.get(`${cx},${cz}`);
    if (!segments) return false;

    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      const vx = s.bx - s.ax;
      const vz = s.bz - s.az;
      const lenSq = vx * vx + vz * vz;
      let t = 0;
      if (lenSq > 1e-6) {
        t = ((x - s.ax) * vx + (z - s.az) * vz) / lenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
      }
      const dx = x - (s.ax + vx * t);
      const dz = z - (s.az + vz * t);
      const limit = s.halfWidth + extraMargin;
      if (dx * dx + dz * dz < limit * limit) {
        return true;
      }
    }
    return false;
  }

  private static isBeachfrontPaverRoad(road: OsmRoad): boolean {
    if (BEACHFRONT_PAVER_ROAD_IDS.has(road.id)) return true;
    if (
      road.id !== ROUNDABOUT_TO_BEACH_SPLIT_ROAD_ID &&
      road.name.includes('บางแสนสาย 1') &&
      road.points.length >= 2
    ) {
      const mid = road.points[Math.floor(road.points.length * 0.5)];
      return mid[1] >= -50;
    }
    return false;
  }

  /**
   * Renders OSM `landuse=commercial/retail` plazas and `leisure` parks cleanly
   * above `Y_LAND_BASE` and beneath sidewalks/roads (zero Z-fighting).
   */
  private static buildLanduseZonesGeometry(
    zones: OsmZones | undefined,
    matSet: WorldMaterialSet,
    group: THREE.Group,
    geometries: THREE.BufferGeometry[],
  ): void {
    if (!zones) return;

    if (zones.commercial && zones.commercial.length > 0) {
      const geo = this.mergePolygons(zones.commercial, Y_COMMERCIAL_ZONE, 6.0);
      if (geo) {
        const mesh = new THREE.Mesh(geo, matSet.commercialPlaza);
        mesh.receiveShadow = true;
        mesh.name = 'OsmCommercialZones';
        group.add(mesh);
        geometries.push(geo);
      }
    }

    if (zones.leisure && zones.leisure.length > 0) {
      const geo = this.mergePolygons(zones.leisure, Y_LEISURE_ZONE, 12.0);
      if (geo) {
        const mesh = new THREE.Mesh(geo, matSet.leisurePark);
        mesh.receiveShadow = true;
        mesh.name = 'OsmLeisureParks';
        group.add(mesh);
        geometries.push(geo);
      }
    }
  }

  /**
   * Builds ALL Bangsaen buildings into 4 cohesive Coastal Shophouse `InstancedMesh` layers
   * (4 Draw Calls total for locked 60 FPS):
   * 1) Real OSM building & commercial/tourism way footprints (`data.buildings`)
   * 2) Real OSM POI nodes (`amenity` cafes/restaurants, `shop`, `tourism` hotels) oriented to nearest street
   * 3) Procedural Roadside Shophouse Fill (1–3 story pastel/cream Thai coastal shophouses) along empty
   *    gaps on the shop side of Upper & Lower Bangsaen beachfront roads + Bangsaen Roundabout approach,
   *    automatically facing the road with a clean pedestrian sidewalk setback.
   */
  private static buildCoastalBuildingsAndRoadsideFill(
    osmBuildings: readonly OsmBuilding[],
    osmPois: readonly OsmPoi[],
    roads: readonly OsmRoad[],
    localCoast: readonly [number, number][],
    roundabout: { x: number; z: number } | null,
    roadCoreGrid: RoadCoreSpatialIndex,
    matSet: WorldMaterialSet,
    group: THREE.Group,
    geometries: THREE.BufferGeometry[],
    mountExternalGlb: (
      name: string,
      glbUrl: string,
      normalizeMode: 'unitBox' | 'unitHeight',
      keepOriginXZ: boolean,
      matrices: THREE.Matrix4[],
      options?: {
        castShadow?: boolean;
        receiveShadow?: boolean;
        preservePivotY?: boolean;
        keepRealScale?: boolean;
        colors?: readonly THREE.Color[];
        onPartsLoaded?: (parts: NormalizedGlbPart[]) => void;
        onMounted?: () => void;
      },
    ) => void,
  ): number {
    const variantCount = matSet.shophouseVariants.length;
    const buckets: THREE.Matrix4[][] = Array.from({ length: variantCount }, () => []);
    const bucketTints: number[][] = Array.from({ length: variantCount }, () => []);
    const occupiedCells = new Set<string>();

    // Phase 4: Modular 3D Thai Coastal Building Kit buckets for the Hero Zone & prime beachfront frontage
    // (`x: 0..310, z: -420..420`) — upgraded from boxes to real 3D balconies, awnings, cafe glass & hotel mid-rises!
    type HeroKitKey = 'cafe' | 'shop2f' | 'shop3f' | 'hotel';
    const heroKitBuckets: Record<
      HeroKitKey,
      { matrices: THREE.Matrix4[]; colors: THREE.Color[]; fallbackMatrices: THREE.Matrix4[] }
    > = {
      cafe: { matrices: [], colors: [], fallbackMatrices: [] },
      shop2f: { matrices: [], colors: [], fallbackMatrices: [] },
      shop3f: { matrices: [], colors: [], fallbackMatrices: [] },
      hotel: { matrices: [], colors: [], fallbackMatrices: [] },
    };

    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const yAxis = new THREE.Vector3(0, 1, 0);

    const markOccupied = (x: number, z: number, radiusMeters: number): void => {
      const cell = 6;
      const pad = Math.max(1, Math.ceil(radiusMeters / cell));
      const cx = Math.round(x / cell);
      const cz = Math.round(z / cell);
      for (let ox = -pad; ox <= pad; ox++) {
        for (let oz = -pad; oz <= pad; oz++) {
          occupiedCells.add(`${cx + ox},${cz + oz}`);
        }
      }
    };

    const isOccupied = (x: number, z: number): boolean =>
      occupiedCells.has(`${Math.round(x / 6)},${Math.round(z / 6)}`);

    const footprintHitsRoad = (
      bx: number,
      bz: number,
      w: number,
      d: number,
      rotY: number,
    ): boolean => {
      const cos = Math.cos(rotY);
      const sin = Math.sin(rotY);
      const hw = w * 0.46;
      const hd = d * 0.46;
      const buildingRoadMargin = 0.35;
      if (this.isPointOnRoadCore(roadCoreGrid, bx, bz, buildingRoadMargin)) return true;
      // Check all 4 corners + 4 edge midpoints so wide facades never intrude into angled streets
      for (const sx of [-1, 0, 1]) {
        for (const sz of [-1, 0, 1]) {
          if (sx === 0 && sz === 0) continue;
          const lx = sx * hw;
          const lz = sz * hd;
          const wx = bx + lx * cos + lz * sin;
          const wz = bz - lx * sin + lz * cos;
          if (this.isPointOnRoadCore(roadCoreGrid, wx, wz, buildingRoadMargin)) return true;
        }
      }
      return false;
    };

    const isHero3DZone = (x: number, z: number): boolean =>
      x >= 10 && x <= 310 && z >= -420 && z <= 420;

    const pushHeroKitBuilding = (
      kitKey: HeroKitKey,
      x: number,
      z: number,
      w: number,
      h: number,
      d: number,
      rotY: number,
      tintHex: number,
      scaleFactor = 1.0,
    ): void => {
      pos.set(x, 0, z);
      quat.setFromAxisAngle(yAxis, rotY);
      scale.setScalar(scaleFactor);
      heroKitBuckets[kitKey].matrices.push(new THREE.Matrix4().compose(pos, quat, scale));
      heroKitBuckets[kitKey].colors.push(new THREE.Color(tintHex));

      // Lightweight fallback box matrix in case external GLB is missing or still streaming
      pos.set(x, Y_LAND_BASE, z);
      scale.set(w, h, d);
      heroKitBuckets[kitKey].fallbackMatrices.push(new THREE.Matrix4().compose(pos, quat, scale));
    };

    const pushBuilding = (
      x: number,
      z: number,
      w: number,
      h: number,
      d: number,
      rotY: number,
      variantSeed: number,
      forceHeroKit?: HeroKitKey,
    ): void => {
      const idx = Math.abs(Math.floor(variantSeed)) % variantCount;
      const tintIdx = Math.floor(
        this.hash2D(x * 0.41 + variantSeed * 1.7, z * 0.59 - idx * 3.1) *
          COASTAL_BUILDING_TINT_PALETTE.length,
      );
      const tintHex = COASTAL_BUILDING_TINT_PALETTE[tintIdx % COASTAL_BUILDING_TINT_PALETTE.length];

      // Upgrade prime Hero Zone & beachfront frontage lots to Modular 3D Thai Coastal Kit GLBs!
      if (forceHeroKit || isHero3DZone(x, z)) {
        const kitKey: HeroKitKey =
          forceHeroKit ??
          (h < 5.0
            ? 'cafe'
            : h < 8.4
              ? 'shop2f'
              : h < 12.2
                ? 'shop3f'
                : 'hotel');
        const refW =
          kitKey === 'cafe' ? 10.2 : kitKey === 'shop2f' ? 8.8 : kitKey === 'shop3f' ? 9.4 : 16.4;
        const sf = THREE.MathUtils.clamp(w / refW, 0.86, 1.12);
        pushHeroKitBuilding(kitKey, x, z, w, h, d, rotY, tintHex, sf);
        return;
      }

      pos.set(x, Y_LAND_BASE, z);
      quat.setFromAxisAngle(yAxis, rotY);
      scale.set(w, h, d);
      buckets[idx].push(new THREE.Matrix4().compose(pos, quat, scale));
      bucketTints[idx].push(tintHex);
    };

    // --- Layer 1: Real OSM Building Footprints (including amenity/shop/tourism polygons) ---
    for (const b of osmBuildings) {
      const coastX = this.sampleCoastXAtZ(localCoast, b.z);
      if (b.x < coastX + 18) continue;
      if (roundabout && Math.hypot(b.x - roundabout.x, b.z - roundabout.z) < 26) continue;
      if (this.isPointOnRoadCore(roadCoreGrid, b.x, b.z, 0.35)) continue;

      markOccupied(b.x, b.z, Math.max(b.w, b.d) * 0.42);
      const seed =
        b.kind === 'hotel'
          ? 3
          : Math.floor(Math.abs(b.x * 0.37 + b.z * 0.71) + (b.h > 9.5 ? 2 : 0));
      pushBuilding(b.x, b.z, b.w, b.h, b.d, b.rotY, seed);
    }

    // --- Layer 2: Real OSM POI Nodes (amenity cafes/restaurants, shop, tourism hotels) ---
    // Find nearest road orientation so POI shophouses align naturally with their street
    const coastalMajorRoads = roads.filter(
      (r) =>
        r.points.length >= 2 &&
        (r.type === 'secondary' ||
          r.type === 'tertiary' ||
          r.type === 'primary' ||
          r.type === 'residential'),
    );

    const findNearestRoadYaw = (px: number, pz: number): number => {
      let bestDistSq = Infinity;
      let bestYaw = 0;
      for (const road of coastalMajorRoads) {
        for (let i = 0; i < road.points.length - 1; i++) {
          const a = road.points[i];
          const b = road.points[i + 1];
          const mx = (a[0] + b[0]) * 0.5;
          const mz = (a[1] + b[1]) * 0.5;
          const distSq = (px - mx) * (px - mx) + (pz - mz) * (pz - mz);
          if (distSq < bestDistSq) {
            bestDistSq = distSq;
            bestYaw = Math.atan2(-(b[1] - a[1]), b[0] - a[0]);
          }
        }
      }
      return bestYaw;
    };

    for (const poi of osmPois) {
      const coastX = this.sampleCoastXAtZ(localCoast, poi.z);
      if (poi.x < coastX + 20) continue;
      if (roundabout && Math.hypot(poi.x - roundabout.x, poi.z - roundabout.z) < 26) continue;
      if (isOccupied(poi.x, poi.z)) continue;

      const h1 = this.hash2D(poi.x * 0.83, poi.z * 1.17);
      const h2 = this.hash2D(poi.z * 0.61, poi.x * 0.97);
      const isHotel = poi.kind === 'tourism';
      const w = isHotel ? 12.0 + h1 * 5.0 : 8.5 + h1 * 4.5;
      const d = isHotel ? 10.0 + h2 * 4.0 : 7.5 + h2 * 3.0;
      const h = isHotel ? 9.8 + h1 * 4.2 : 4.5 + h2 * 4.6;
      const rotY = findNearestRoadYaw(poi.x, poi.z);

      if (footprintHitsRoad(poi.x, poi.z, w, d, rotY)) continue;
      // Keep roundabout parking plazas & driveways completely unobstructed by POI nodes (e.g. 7-Eleven/Mr. Coffee on Block S lot)
      if (this.isInsideRoundaboutParkingOpenZone(poi.x, poi.z, roundabout)) continue;
      markOccupied(poi.x, poi.z, Math.max(w, d) * 0.45);
      const poiKit: HeroKitKey | undefined = isHero3DZone(poi.x, poi.z)
        ? isHotel
          ? 'hotel'
          : poi.kind === 'amenity'
            ? 'cafe'
            : 'shop2f'
        : undefined;
      pushBuilding(poi.x, poi.z, w, h, d, rotY, isHotel ? 3 : Math.floor(h1 * 12), poiKit);
    }

    // --- Layer 2B: Curated Hero Zone Coastal Commercial Anchor Buildings around Bangsaen Roundabout ---
    // Anchors real Bangsaen landmarks (Kantary-inspired seafront hotel, Block N/E commercial shophouse rows,
    // and Café Amazon BUU approach) right outside the Block S/E/N open parking aprons with zero road overlap!
    if (roundabout) {
      const heroAnchors: ReadonlyArray<{
        x: number;
        z: number;
        rotY: number;
        kit: HeroKitKey;
        w: number;
        h: number;
        d: number;
      }> = [
        // Kantary-inspired Seafront Boutique Hotel framing the East side of Bangsaen Roundabout behind Block E lot
        { x: 222.0, z: -64.0, rotY: -Math.PI * 0.5 + 0.35, kit: 'hotel', w: 16.4, h: 17.6, d: 13.2 },
        // Café Amazon / Modern Beach Café along BUU approach (south of approach road, east of Block E)
        { x: 234.5, z: -102.5, rotY: 2.62, kit: 'cafe', w: 10.2, h: 4.4, d: 8.6 },
        // Northern commercial row framing Block N parking lot (`northYaw = 0.49`, facing south into lot!)
        { x: 132.0, z: -162.5, rotY: 0.49, kit: 'shop3f', w: 9.4, h: 10.6, d: 10.0 },
        { x: 143.0, z: -168.5, rotY: 0.49, kit: 'shop2f', w: 8.8, h: 7.4, d: 9.6 },
        { x: 154.0, z: -174.5, rotY: 0.49, kit: 'cafe', w: 10.2, h: 4.4, d: 8.6 },
        { x: 166.0, z: -181.0, rotY: 0.49, kit: 'shop3f', w: 9.4, h: 10.6, d: 10.0 },
        // South-East commercial frontage framing the far east border of Block S open parking lot
        { x: 174.0, z: -12.0, rotY: -1.15, kit: 'cafe', w: 10.2, h: 4.4, d: 8.6 },
        { x: 170.5, z: 4.0, rotY: -1.15, kit: 'shop2f', w: 8.8, h: 7.4, d: 9.6 },
        { x: 166.0, z: 18.0, rotY: -1.15, kit: 'shop3f', w: 9.4, h: 10.6, d: 10.0 },
      ];

      for (let i = 0; i < heroAnchors.length; i++) {
        const a = heroAnchors[i];
        if (isOccupied(a.x, a.z)) continue;
        if (footprintHitsRoad(a.x, a.z, a.w, a.d, a.rotY)) continue;
        markOccupied(a.x, a.z, Math.max(a.w, a.d) * 0.48);
        pushBuilding(a.x, a.z, a.w, a.h, a.d, a.rotY, i + 1, a.kit);
      }
    }

    // --- Layer 3: Procedural Roadside Shophouse Fill along Beachfront & Roundabout Frontage ---
    // Fills empty inland lots along Bangsaen Sai 1 (Upper + Lower/Wonnapha) and Bangsaen Approach
    // with 1–3 story coastal shophouses facing the road with a clean sidewalk setback.
    const fillRoadsideFrontage = (
      road: OsmRoad,
      sideMode: 'inlandEast' | 'both',
      minZ: number,
      maxZ: number,
      maxDistFromOrigin = Infinity,
    ): void => {
      if (road.points.length < 2) return;
      // Real OSM road width (Wonnapha `154652978` = 9.5 m -> halfRoadW = 4.75 m, synced with Slice & Frontage)
      const halfRoadW = Math.max(road.width * 0.5, 2.0);
      const sides = sideMode === 'both' ? [1, -1] : [1];

      for (const sideSign of sides) {
        let accum = 6.0;
        for (let i = 0; i < road.points.length - 1; i++) {
          const a = road.points[i];
          const b = road.points[i + 1];
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const segLen = Math.hypot(dx, dz);
          if (segLen < 1) continue;

          const ux = dx / segLen;
          const uz = dz / segLen;
          let nx = -uz;
          let nz = ux;
          if (sideMode === 'inlandEast') {
            if (nx < 0) {
              nx = -nx;
              nz = -nz;
            }
          } else {
            nx *= sideSign;
            nz *= sideSign;
          }

          // Align local +Z facade directly facing the main road (-nx, -nz)
          const rotY = Math.atan2(-nx, -nz);

          let d = accum;
          while (d <= segLen) {
            const rx = a[0] + ux * d;
            const rz = a[1] + uz * d;

            if (rz >= minZ && rz <= maxZ && Math.hypot(rx, rz) <= maxDistFromOrigin) {
              const h1 = this.hash2D(rx * 0.67 + sideSign * 7, rz * 0.93);
              const h2 = this.hash2D(rz * 0.53, rx * 1.21 - sideSign * 5);
              const h3 = this.hash2D(rx * 1.41, rz * 0.77 + sideSign * 3);

              // Small occasional alleyway / courtyard breathing gap (~12%) for natural urban rhythm
              if (h3 > 0.12) {
                const w = 9.2 + h1 * 4.4;
                const depth = 8.4 + h2 * 3.4;
                // Real-world Thai coastal shophouse scale (1F: 3.6–4.4 m, 2F: 6.8–7.8 m, 3F: 10.0–11.4 m)
                const height =
                  h3 < 0.34
                    ? 3.6 + h1 * 0.8 // 1-story beach cafe / stall
                    : h3 < 0.78
                      ? 6.8 + h2 * 1.0 // 2-story coastal shophouse
                      : 10.0 + h1 * 1.4; // 3-story shophouse / guest house

                // Deterministic sidewalk setback (2.8–4.8 m) breaks robotic straight-line frontage
                const hSetback = this.hash2D(rx * 0.89 - sideSign * 11, rz * 1.13 + sideSign * 5);
                const sidewalkSetback = 2.8 + hSetback * 2.0;
                const centerOffset = halfRoadW + sidewalkSetback + depth * 0.5;
                const bx = rx + nx * centerOffset;
                const bz = rz + nz * centerOffset;

                const coastX = this.sampleCoastXAtZ(localCoast, bz);
                const nearRoundabout =
                  roundabout !== null && Math.hypot(bx - roundabout.x, bz - roundabout.z) < 26.5;
                // Keep all 3 roundabout storefront parking lots & driveway openings (Blocks S, E, N)
                // completely clear of procedural fill buildings so cars turn & park freely!
                const inRoundaboutParkingPlaza =
                  (bx >= 88 && bx <= 165 && bz >= -62 && bz <= 32) || // Block S Wide-Open South Parking Lot
                  (bx >= 156 && bx <= 204 && bz >= -82 && bz <= -36) || // Block E East Parking + Driveways
                  (bx >= 98 && bx <= 205 && bz >= -146 && bz <= -94); // Block N North-East Parking + Driveways

                if (
                  bx > coastX + 19 &&
                  !nearRoundabout &&
                  !inRoundaboutParkingPlaza &&
                  !isOccupied(bx, bz) &&
                  !footprintHitsRoad(bx, bz, w, depth, rotY)
                ) {
                  markOccupied(bx, bz, Math.min(w, depth) * 0.44);
                  // Distribute across all 8 distinct coastal facade styles deterministically
                  const variant =
                    height > 9.8
                      ? [2, 5, 7][Math.floor(h2 * 3) % 3]
                      : Math.floor(h2 * variantCount) % variantCount;
                  pushBuilding(bx, bz, w, height, depth, rotY, variant);
                }
              }
            }

            // Tight row-shophouse cadence (~11.5–14.5m center-to-center)
            const step = 11.8 + this.hash2D(rx * 0.31, rz * 0.49) * 3.2;
            d += step;
          }
          accum = d - segLen;
        }
      }
    };

    // --- Layer 3: Procedural Roadside Shophouse Fill across the entire Bangsaen Coastal District ---
    // 3A) Primary beachfront shopfronts (`บางแสนสาย 1` Upper + Lower/Wonnapha) & Roundabout Approach
    // 3B) Secondary coastal district streets (`บางแสนสาย 2`, `บางแสนล่าง ซอย 2..14`, inland blocks
    //     within 340m of the coast where OSM footprints are sparse) so the opposite side never looks empty.
    for (const road of roads) {
      if (road.id === 154652978) {
        // Lower Bangsaen / Wonnapha beachfront shop side (z = -54..1520)
        fillRoadsideFrontage(road, 'inlandEast', -54, 1520);
      } else if (road.id === 36817678) {
        // Upper Bangsaen beachfront shop side (z = -1450..-102)
        fillRoadsideFrontage(road, 'inlandEast', -1450, -102);
      } else if (road.id === 154463462 || road.id === 472743062) {
        // ถนนลงหาดบางแสน boulevard approaching Bangsaen Roundabout (McDonald's / commercial row)
        fillRoadsideFrontage(road, 'both', -460, 60, 560);
      } else if (
        road.points.length >= 2 &&
        (road.type === 'secondary' ||
          road.type === 'tertiary' ||
          road.type === 'residential' ||
          road.type === 'unclassified') &&
        road.id !== 154464422 &&
        road.id !== 1320610147 &&
        road.id !== 694840182
      ) {
        const mid = road.points[Math.floor(road.points.length * 0.5)];
        const coastX = this.sampleCoastXAtZ(localCoast, mid[1]);
        const inlandDist = mid[0] - coastX;
        if (mid[1] >= -1450 && mid[1] <= 1540 && inlandDist >= 24 && inlandDist <= 340) {
          fillRoadsideFrontage(road, 'both', -1450, 1540);
        }
      }
    }

    // Build shared unit BoxGeometry anchored at y = 0 (minY = 0, maxY = 1)
    const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    unitBoxGeo.translate(0, 0.5, 0);
    geometries.push(unitBoxGeo);

    const scratchTint = new THREE.Color();
    let totalBuildings = 0;
    for (let v = 0; v < variantCount; v++) {
      const matrices = buckets[v];
      const tints = bucketTints[v];
      if (matrices.length === 0) continue;
      const inst = new THREE.InstancedMesh(
        unitBoxGeo,
        matSet.shophouseVariants[v],
        matrices.length,
      );
      inst.name = `OsmCoastalShophouses_Style${v + 1}`;
      inst.castShadow = true;
      inst.receiveShadow = true;
      for (let i = 0; i < matrices.length; i++) {
        inst.setMatrixAt(i, matrices[i]);
        scratchTint.setHex(tints[i]);
        inst.setColorAt(i, scratchTint);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.computeBoundingSphere();
      group.add(inst);
      totalBuildings += matrices.length;
    }

    // Mount Phase 4 Modular 3D Thai Coastal Building Kit GLBs with instant procedural box fallback!
    const heroKitSpecs: ReadonlyArray<{
      key: HeroKitKey;
      name: string;
      url: string;
      fallbackStyleIdx: number;
    }> = [
      { key: 'cafe', name: 'HeroThaiBeachCafes_GLB', url: ENV_MODEL_PATHS.thaiBeachCafe, fallbackStyleIdx: 3 },
      { key: 'shop2f', name: 'HeroThaiShophouses2F_GLB', url: ENV_MODEL_PATHS.thaiShophouse2F, fallbackStyleIdx: 0 },
      { key: 'shop3f', name: 'HeroThaiShophouses3F_GLB', url: ENV_MODEL_PATHS.thaiShophouse3F, fallbackStyleIdx: 2 },
      { key: 'hotel', name: 'HeroThaiHotelsMidrise_GLB', url: ENV_MODEL_PATHS.thaiHotelMidrise, fallbackStyleIdx: 7 },
    ];

    const isTouchDevice =
      typeof window !== 'undefined' &&
      ((typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) ||
        navigator.maxTouchPoints > 1);

    for (const spec of heroKitSpecs) {
      const b = heroKitBuckets[spec.key];
      if (b.matrices.length === 0) continue;
      totalBuildings += b.matrices.length;

      // Instant fallback box InstancedMesh retired atomically once the Draco 3D GLB mounts
      const fallbackInst = new THREE.InstancedMesh(
        unitBoxGeo,
        matSet.shophouseVariants[spec.fallbackStyleIdx % variantCount],
        b.fallbackMatrices.length,
      );
      fallbackInst.name = `${spec.name}_Fallback`;
      fallbackInst.castShadow = !isTouchDevice;
      fallbackInst.receiveShadow = true;
      for (let i = 0; i < b.fallbackMatrices.length; i++) {
        fallbackInst.setMatrixAt(i, b.fallbackMatrices[i]);
        fallbackInst.setColorAt(i, b.colors[i]);
      }
      fallbackInst.instanceMatrix.needsUpdate = true;
      if (fallbackInst.instanceColor) fallbackInst.instanceColor.needsUpdate = true;
      fallbackInst.computeBoundingSphere();
      group.add(fallbackInst);

      mountExternalGlb(spec.name, spec.url, 'unitBox', true, b.matrices, {
        castShadow: !isTouchDevice,
        receiveShadow: true,
        preservePivotY: true,
        keepRealScale: true,
        colors: b.colors,
        onMounted: () => {
          group.remove(fallbackInst);
          fallbackInst.dispose();
        },
      });
    }

    return totalBuildings;
  }

  /**
   * Instantiates the user's `street-lamp.glb` along real OSM highway sidewalks,
   * oriented perpendicular to each road segment with strict intersection/roundabout clearance
   * and direct live emissive modulation on the GLB's own `LightOn` material.
   */
  private static buildStreetlampInstances(
    roads: readonly OsmRoad[],
    localCoast: readonly [number, number][],
    roundabout: { x: number; z: number } | null,
    roadCoreGrid: RoadCoreSpatialIndex,
    mountExternalGlb: (
      name: string,
      glbUrl: string,
      normalizeMode: 'unitBox' | 'unitHeight',
      keepOriginXZ: boolean,
      matrices: THREE.Matrix4[],
      options?: {
        castShadow?: boolean;
        receiveShadow?: boolean;
        onPartsLoaded?: (parts: NormalizedGlbPart[]) => void;
      },
    ) => void,
    onLampEmissiveMaterial: (mat: THREE.MeshStandardMaterial) => void,
  ): number {
    const matrices: THREE.Matrix4[] = [];
    const occupiedCells = new Set<string>();

    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const yAxis = new THREE.Vector3(0, 1, 0);

    for (const road of roads) {
      if (road.points.length < 2 || matrices.length >= MAX_STREETLAMP_INSTANCES) continue;
      // Skip placing lamps inside the roundabout ring itself or tiny junction connectors
      if (road.id === 154464422 || road.id === 1320610147 || road.id === 694840182) continue;

      const nameLower = road.name.toLowerCase();
      const isBeachRoad =
        nameLower.includes('บางแสนสาย 1') ||
        nameLower.includes('ลงหาดบางแสน') ||
        nameLower.includes('แสนสุข') ||
        nameLower.includes('บางแสนสาย 2');

      const midPt = road.points[Math.floor(road.points.length * 0.5)];
      const nearCoast =
        localCoast.length > 0 &&
        Math.abs(midPt[0] - this.sampleCoastXAtZ(localCoast, midPt[1])) < 140;

      const eligible =
        LAMP_ROAD_TYPES.has(road.type) ||
        isBeachRoad ||
        (nearCoast && (road.type === 'residential' || road.type === 'unclassified'));

      if (!eligible) continue;

      const spacing = isBeachRoad || nearCoast ? 32 : 44;
      const offset = road.width * 0.5 + 1.15;
      let accum = spacing * 0.5;

      for (let i = 0; i < road.points.length - 1; i++) {
        if (matrices.length >= MAX_STREETLAMP_INSTANCES) break;

        const a = road.points[i];
        const b = road.points[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const segLen = Math.hypot(dx, dz);
        if (segLen < 1) continue;

        const ux = dx / segLen;
        const uz = dz / segLen;
        let nx = -uz;
        let nz = ux;
        // On Lower Bangsaen beachfront road, keep poles neatly on the inland curb (East) away from palms
        if (road.id === 154652978 && nx < 0) {
          nx = -nx;
          nz = -nz;
        }
        // Align lamp arm overhang (glTF -Z) straight over the road carriageway
        const rotY = Math.atan2(nx, nz);

        let d = accum;
        while (d <= segLen && matrices.length < MAX_STREETLAMP_INSTANCES) {
          const px = a[0] + ux * d + nx * offset;
          const pz = a[1] + uz * d + nz * offset;
          if (roundabout && Math.hypot(px - roundabout.x, pz - roundabout.z) < 25.0) {
            d += spacing;
            continue;
          }
          // Never place a streetlight inside any road's carriageway / intersection (+0.15 m curb safety)
          if (this.isPointOnRoadCore(roadCoreGrid, px, pz, 0.15)) {
            d += spacing;
            continue;
          }
          const cellKey = `${Math.round(px / 18)},${Math.round(pz / 18)}`;
          if (!occupiedCells.has(cellKey)) {
            occupiedCells.add(cellKey);
            const hRand = this.hash2D(px * 0.7, pz * 1.1);
            const heightMeters = 7.6 * (0.94 + hRand * 0.12);
            const hasRaisedWalk =
              (SIDEWALK_ROAD_TYPES.has(road.type) || road.id === 154652978 || road.id === 36817678) &&
              !this.isInsideRoundaboutParkingOpenZone(px, pz, roundabout);
            const baseY = hasRaisedWalk ? Y_RAISED_SIDEWALK - 0.01 : Y_SIDEWALK;
            pos.set(px, baseY, pz);
            quat.setFromAxisAngle(yAxis, rotY);
            scale.setScalar(heightMeters);
            matrices.push(new THREE.Matrix4().compose(pos, quat, scale));
          }
          d += spacing;
        }
        accum = d - segLen;
      }
    }

    mountExternalGlb('OsmStreetLamps_GLB', ENV_MODEL_PATHS.streetLamp, 'unitHeight', true, matrices, {
      castShadow: false,
      receiveShadow: true,
      onPartsLoaded: (parts) => {
        for (const p of parts) {
          if (
            p.material instanceof THREE.MeshStandardMaterial &&
            (p.material.name.toLowerCase().includes('lighton') ||
              p.material.emissive.getHex() !== 0x000000)
          ) {
            p.material.emissive.setHex(0xffd696);
            onLampEmissiveMaterial(p.material);
          }
        }
      },
    });

    return matrices.length;
  }

  /**
   * Instantiates the user's realistic coconut palm (`palm-tree.glb`) along BOTH:
   * 1) Lower Bangsaen / Wonnapha Beachfront (`บางแสนสาย 1`, z = -54..1547) — lush coastal palm
   *    corridor hugging the seaward edge of the interlocking paver road just like real Bangsaen;
   * 2) Upper Bangsaen Beachfront (`z = -1450..-58`) along the real OSM coastline.
   * Every palm has full random Y rotation (0–360°), organic scale (0.85–1.25), and base flush on sand.
   */
  private static buildCoastalPalmInstances(
    localCoast: readonly [number, number][],
    roads: readonly OsmRoad[],
    roadClearance: Set<string>,
    mountExternalGlb: (
      name: string,
      glbUrl: string,
      normalizeMode: 'unitBox' | 'unitHeight',
      keepOriginXZ: boolean,
      matrices: THREE.Matrix4[],
      options?: {
        castShadow?: boolean;
        receiveShadow?: boolean;
        onPartsLoaded?: (parts: NormalizedGlbPart[]) => void;
      },
    ) => void,
  ): number {
    if (localCoast.length < 2) return 0;

    const matrices: THREE.Matrix4[] = [];
    const occupiedPalms = new Set<string>();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const scale = new THREE.Vector3();

    const BASE_PALM_HEIGHT = 9.4;

    const tryAddPalm = (px: number, pz: number, h1: number, h2: number, h3: number): void => {
      if (matrices.length >= MAX_PALM_INSTANCES) return;
      const coastX = this.sampleCoastXAtZ(localCoast, pz);
      // Keep trunks safely on dry beach sand (never standing in the ocean) and clear of roads
      if (px < coastX + 3.6) return;
      if (this.isPointOnRoad(roadClearance, px, pz)) return;

      const cellKey = `${Math.round(px / 3.8)},${Math.round(pz / 3.8)}`;
      if (occupiedPalms.has(cellKey)) return;
      occupiedPalms.add(cellKey);

      const scaleFactor = 0.85 + h2 * 0.4; // 0.85 - 1.25 organic height range
      pos.set(px, Y_BEACH_APRON, pz);
      euler.set((h1 - 0.5) * 0.11, h3 * Math.PI * 2, (h2 - 0.5) * 0.11, 'YXZ');
      quat.setFromEuler(euler);
      scale.setScalar(BASE_PALM_HEIGHT * scaleFactor);
      matrices.push(new THREE.Matrix4().compose(pos, quat, scale));
    };

    // Layer A: Adaptive Spatial Layout Rev.3 Palm Belts along Upper (`36817678`) & Wonnapha (`154652978`)
    // - Upper Bangsaen (`36817678`): TWO distinct organic coconut palm belts
    //     1) Green Median Belt separating Red Khao Sam Muk road from Blue pedestrian walkway
    //     2) Green Seaward Belt bordering golden Bangsaen sand (ZERO palms inside 6.0m open walk lane or stalls!)
    // - Wonnapha (`154652978`): Sparser natural seaside palm pockets between paver road and seawall (never clipping seawall!)
    const beachfrontRoads = roads.filter((r) => r.id === 154652978 || r.id === 36817678);
    for (const beachRoad of beachfrontRoads) {
      if (beachRoad.points.length < 2) continue;
      const isUpperBangsaen = beachRoad.id === 36817678;
      const ROADSIDE_PALM_SPACING = isUpperBangsaen ? 5.6 : 15.5;
      const halfRoadW = Math.max(beachRoad.width * 0.5, 2.0);
      let accum = isUpperBangsaen ? 3.0 : 9.0;

      for (let i = 0; i < beachRoad.points.length - 1; i++) {
        if (matrices.length >= MAX_PALM_INSTANCES) break;
        const a = beachRoad.points[i];
        const b = beachRoad.points[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const segLen = Math.hypot(dx, dz);
        if (segLen < 0.5) continue;

        const ux = dx / segLen;
        const uz = dz / segLen;
        // Choose perpendicular pointing West (seaward, negative X)
        let seaX = -uz;
        let seaZ = ux;
        if (seaX > 0) {
          seaX = -seaX;
          seaZ = -seaZ;
        }

        let d = accum;
        while (d <= segLen && matrices.length < MAX_PALM_INSTANCES) {
          const rx = a[0] + ux * d;
          const rz = a[1] + uz * d;

          if (rz >= -1450 && rz <= 1550) {
            const h1 = this.hash2D(rx * 0.73, rz * 1.19);
            const h2 = this.hash2D(rz * 0.81, rx * 0.57);
            const h3 = this.hash2D(rx * 1.37, rz * 0.93);

            if (isUpperBangsaen) {
              const avail = measurePerpDistToCoast(localCoast, rx, rz) - halfRoadW;
              const bands = solveBangsaenCoastalBands(avail);

              // Belt 1: Green Median Palm Grove separating Red Khao Sam Muk road from Blue walkway
              if (h1 > 0.14) {
                const minMed = halfRoadW + 2.2;
                const maxMed = Math.max(minMed + 1.0, halfRoadW + bands.palmMedian - 1.5);
                const distMed = THREE.MathUtils.lerp(minMed, maxMed, h2);
                const jitterMed = (h3 - 0.5) * 2.4;
                tryAddPalm(
                  rx + seaX * distMed + ux * jitterMed,
                  rz + seaZ * distMed + uz * jitterMed,
                  h1,
                  h2,
                  h3,
                );
              }

              // Belt 2: Seaward Green Palm Belt bordering golden Bangsaen sand (strictly WEST of Blue stalls)
              const h4 = this.hash2D(rx * 1.91, rz * 0.43);
              if (h4 > 0.18) {
                const blueOuter =
                  halfRoadW + bands.palmMedian + bands.stallEast + bands.openWalk + bands.stallWest;
                const minSea = blueOuter + 1.5;
                const maxSea = Math.max(minSea + 1.2, blueOuter + bands.palmWest - 1.2);
                const distSea = THREE.MathUtils.lerp(minSea, maxSea, h1);
                const jitterSea = (h2 - 0.5) * 2.8;
                tryAddPalm(
                  rx + seaX * distSea + ux * jitterSea,
                  rz + seaZ * distSea + uz * jitterSea,
                  h4,
                  h1,
                  h2,
                );
              }
            } else {
              // Wonnapha Beachfront: sparser organic palm pockets tucked neatly along the 3.4m promenade
              // shoulder (inside seawall at halfRoadW + 3.4m), leaving clear ocean & rock-armor sightlines
              if (h1 > 0.25) {
                const jitter = (h2 - 0.5) * 4.5;
                const distWon = halfRoadW + 1.85 + h1 * 0.85;
                tryAddPalm(
                  rx + seaX * distWon + ux * jitter,
                  rz + seaZ * distWon + uz * jitter,
                  h1,
                  h2,
                  h3,
                );
              }
            }
          }

          d += ROADSIDE_PALM_SPACING * (0.85 + this.hash2D(rx * 0.37, rz * 0.61) * 0.35);
        }
        accum = d - segLen;
      }
    }

    // Layer B: Additional organic palm pockets strictly along Upper Bangsaen Beach (`z <= -100`, NEVER on Wonnapha rocks!)
    const UPPER_PALM_SPACING = 11.5;
    let accum = 4.0;

    for (let i = 0; i < localCoast.length - 1; i++) {
      if (matrices.length >= MAX_PALM_INSTANCES) break;

      const a = localCoast[i];
      const b = localCoast[i + 1];
      const maxSegZ = Math.max(a[1], b[1]);
      const minSegZ = Math.min(a[1], b[1]);
      if (maxSegZ < -1450 || minSegZ > -100) continue;

      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.5) continue;

      const ux = dx / segLen;
      const uz = dz / segLen;
      const inX = uz;
      const inZ = -ux;

      let d = accum;
      while (d <= segLen && matrices.length < MAX_PALM_INSTANCES) {
        const baseX = a[0] + ux * d;
        const baseZ = a[1] + uz * d;

        if (baseZ >= -1450 && baseZ <= -105) {
          const h1 = this.hash2D(baseX + 19.3, baseZ - 11.7);
          const h2 = this.hash2D(baseZ * 0.8 + 7.1, baseX * 0.6);
          const h3 = this.hash2D(baseX * 1.4 - 5.2, baseZ * 1.1);
          // Stay in the seaward palm belt (14..21m inland from coastline, cleanly clear of the Blue walkway)
          const inlandDist = 15.0 + h1 * 5.0;
          const jitterAlong = (h2 - 0.5) * 4.2;
          tryAddPalm(
            baseX + inX * inlandDist + ux * jitterAlong,
            baseZ + inZ * inlandDist + uz * jitterAlong,
            h1,
            h2,
            h3,
          );
        }

        d += UPPER_PALM_SPACING;
      }
      accum = d - segLen;
    }

    // Layer C: Intentional coconut palms anchored inside the framed concrete planter islands around the roundabout
    const planterPalms: readonly [number, number][] = [
      [88.5, -90.5],
      [91.0, -96.8],
      [87.2, -98.5],
      [64.0, -68.0],
      [121.0, -102.0],
      [164.0, -72.0],
    ];
    for (let i = 0; i < planterPalms.length; i++) {
      const [px, pz] = planterPalms[i];
      const h1 = this.hash2D(px * 0.9 + i, pz * 1.1);
      const h2 = this.hash2D(pz * 0.7, px * 0.8 + i);
      const h3 = this.hash2D(px * 1.3, pz * 0.6 - i);
      pos.set(px, 0.2, pz);
      euler.set((h1 - 0.5) * 0.08, h3 * Math.PI * 2, (h2 - 0.5) * 0.08, 'YXZ');
      quat.setFromEuler(euler);
      scale.setScalar(BASE_PALM_HEIGHT * (0.88 + h2 * 0.22));
      matrices.push(new THREE.Matrix4().compose(pos, quat, scale));
    }

    const isTouchDevice =
      typeof window !== 'undefined' &&
      ((typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) ||
        navigator.maxTouchPoints > 1);

    mountExternalGlb('OsmCoastalPalms_GLB', ENV_MODEL_PATHS.palmTree, 'unitHeight', true, matrices, {
      castShadow: !isTouchDevice,
      receiveShadow: true,
    });

    return matrices.length;
  }

  /**
   * Instantiates `bangsaen-beach-umbrella.glb` in organized beachfront vendor clusters
   * directly beneath & seaward of the coconut palm promenade along BOTH Upper Bangsaen
   * (`36817678`) and Lower Bangsaen / Wonnapha (`154652978`), plus shoreline rows where
   * the beach is wide — eliminating empty sand deserts at 60 FPS via a single InstancedMesh.
   */
  private static buildBeachUmbrellaInstances(
    localCoast: readonly [number, number][],
    roads: readonly OsmRoad[],
    roadClearance: Set<string>,
    mountExternalGlb: (
      name: string,
      glbUrl: string,
      normalizeMode: 'unitBox' | 'unitHeight',
      keepOriginXZ: boolean,
      matrices: THREE.Matrix4[],
      options?: {
        castShadow?: boolean;
        receiveShadow?: boolean;
        onPartsLoaded?: (parts: NormalizedGlbPart[]) => void;
      },
    ) => void,
  ): number {
    if (localCoast.length < 2) return 0;

    const matrices: THREE.Matrix4[] = [];
    const occupiedUmbrellas = new Set<string>();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const scale = new THREE.Vector3();

    const BASE_UMBRELLA_HEIGHT = 2.52;

    const tryAddUmbrella = (
      px: number,
      pz: number,
      seaFacingYaw: number,
      h1: number,
      h2: number,
    ): void => {
      if (matrices.length >= MAX_UMBRELLA_INSTANCES) return;
      const coastX = this.sampleCoastXAtZ(localCoast, pz);
      // Stay cleanly on dry beach sand (never in the ocean) and clear of all roads
      if (px < coastX + 5.8) return;
      if (this.isPointOnRoad(roadClearance, px, pz)) return;

      const cellKey = `${Math.round(px / 2.7)},${Math.round(pz / 2.7)}`;
      if (occupiedUmbrellas.has(cellKey)) return;
      occupiedUmbrellas.add(cellKey);

      const scaleFactor = 0.88 + h2 * 0.24;
      pos.set(px, Y_BEACH_APRON, pz);
      euler.set(
        (h1 - 0.5) * 0.07,
        seaFacingYaw + (h2 - 0.5) * 0.16,
        (h2 - 0.5) * 0.07,
        'YXZ',
      );
      quat.setFromEuler(euler);
      scale.setScalar(BASE_UMBRELLA_HEIGHT * scaleFactor);
      matrices.push(new THREE.Matrix4().compose(pos, quat, scale));
    };

    // Layer A: Bangsaen Beach umbrellas strictly inside Band 5 (Golden Sand west of Seaward Palm Belt)
    // - Upper Bangsaen (`36817678`): ZERO umbrellas in the Blue pedestrian walk or on roads!
    // - Wonnapha (`154652978`): Stops umbrellas past `z > 30` so Wonnapha's seawall & coastal rocks stay visually distinct!
    const beachfrontRoads = roads.filter((r) => r.id === 154652978 || r.id === 36817678);
    const UMBRELLA_SPACING = 3.4;
    const BLOCK_CYCLE = 48;
    const BLOCK_FILL = 32;

    for (const beachRoad of beachfrontRoads) {
      if (beachRoad.points.length < 2 || matrices.length >= MAX_UMBRELLA_INSTANCES) continue;
      const isUpperBangsaen = beachRoad.id === 36817678;
      const halfRoadW = Math.max(beachRoad.width * 0.5, 2.0);
      let totalAlong = 0;
      let accum = 4.0;

      for (let i = 0; i < beachRoad.points.length - 1; i++) {
        if (matrices.length >= MAX_UMBRELLA_INSTANCES) break;
        const a = beachRoad.points[i];
        const b = beachRoad.points[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const segLen = Math.hypot(dx, dz);
        if (segLen < 0.5) continue;

        const ux = dx / segLen;
        const uz = dz / segLen;
        let seaX = -uz;
        let seaZ = ux;
        if (seaX > 0) {
          seaX = -seaX;
          seaZ = -seaZ;
        }
        const seaFacingYaw = Math.atan2(seaX, seaZ);

        let d = accum;
        while (d <= segLen && matrices.length < MAX_UMBRELLA_INSTANCES) {
          const distPos = totalAlong + d;
          const rx = a[0] + ux * d;
          const rz = a[1] + uz * d;

          if (isUpperBangsaen) {
            if (rz >= -1420 && rz <= -108 && distPos % BLOCK_CYCLE < BLOCK_FILL) {
              const avail = measurePerpDistToCoast(localCoast, rx, rz) - halfRoadW;
              const bands = solveBangsaenCoastalBands(avail);
              const sandInner =
                halfRoadW +
                bands.palmMedian +
                bands.stallEast +
                bands.openWalk +
                bands.stallWest +
                bands.palmWest +
                2.2;
              const sandOuter = halfRoadW + avail - 6.0;
              if (sandOuter > sandInner + 2.0) {
                const clusterId = Math.floor(distPos / BLOCK_CYCLE);
                const rowCount = clusterId % 2 === 0 ? 3 : 2;
                for (let row = 0; row < rowCount; row++) {
                  if (matrices.length >= MAX_UMBRELLA_INSTANCES) break;
                  const h1 = this.hash2D(rx + row * 13.7, rz - row * 29.1);
                  const h2 = this.hash2D(rz * 0.7 + row * 5.3, rx * 0.9);
                  const tRow = rowCount > 1 ? row / (rowCount - 1) : 0.5;
                  const seaDist = THREE.MathUtils.lerp(sandInner, sandOuter, tRow) + (h1 - 0.5) * 0.7;
                  tryAddUmbrella(rx + seaX * seaDist, rz + seaZ * seaDist, seaFacingYaw, h1, h2);
                }
              }
            }
          } else {
            // Wonnapha Beachfront (`154652978`): ZERO beach umbrellas (distinct seawall + coastal granite rock identity)
          }

          d += UMBRELLA_SPACING;
        }
        accum = d - segLen;
        totalAlong += segLen;
      }
    }

    // Layer B: Shoreline-side vendor clusters strictly on Upper Bangsaen Beach (`z <= -100`)
    let totalAlong = 0;
    let accum = 4.0;
    for (let i = 0; i < localCoast.length - 1; i++) {
      if (matrices.length >= MAX_UMBRELLA_INSTANCES) break;

      const a = localCoast[i];
      const b = localCoast[i + 1];
      const maxSegZ = Math.max(a[1], b[1]);
      const minSegZ = Math.min(a[1], b[1]);
      if (maxSegZ < -1400 || minSegZ > -100) continue;

      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.5) continue;

      const ux = dx / segLen;
      const uz = dz / segLen;
      const inX = uz;
      const inZ = -ux;
      const seaFacingYaw = Math.atan2(-inX, -inZ);

      let d = accum;
      while (d <= segLen && matrices.length < MAX_UMBRELLA_INSTANCES) {
        const distPos = totalAlong + d;
        const baseX = a[0] + ux * d;
        const baseZ = a[1] + uz * d;

        if (baseZ >= -1380 && baseZ <= -105 && (distPos + 14) % BLOCK_CYCLE < 28) {
          for (const row of [0, 1]) {
            if (matrices.length >= MAX_UMBRELLA_INSTANCES) break;
            const h1 = this.hash2D(baseX + row * 17.3, baseZ - row * 23.1);
            const h2 = this.hash2D(baseZ * 0.7 + row * 9.1, baseX * 0.9);
            const inlandDist = 7.5 + row * 3.8 + (h1 - 0.5) * 0.65;
            tryAddUmbrella(
              baseX + inX * inlandDist,
              baseZ + inZ * inlandDist,
              seaFacingYaw,
              h1,
              h2,
            );
          }
        }

        d += 3.6;
      }
      accum = d - segLen;
      totalAlong += segLen;
    }

    // Disable shadow casting on 2,400+ small beach umbrellas to slash shadow-map fill rate (especially iPad Safari)
    mountExternalGlb(
      'OsmBangsaenUmbrellas_GLB',
      ENV_MODEL_PATHS.beachUmbrella,
      'unitHeight',
      false,
      matrices,
      { castShadow: false, receiveShadow: true },
    );

    return matrices.length;
  }

  /**
   * Generates decoupled OSM Road (Asphalt + Lower Bangsaen Brick Pavers), Raised 3D Sidewalks (+0.14m),
   * Roundabout Inner Apron + B&W Thai Curb Ring (closing the 3.71m monument gap), and Lane Markings.
   */
  private static buildRoadsAndSidewalksGeometry(
    roads: readonly OsmRoad[],
    roundabout: { x: number; z: number } | null,
    matSet: WorldMaterialSet,
    group: THREE.Group,
    geometries: THREE.BufferGeometry[],
    extraMaterials: THREE.Material[],
    extraTextures: THREE.Texture[],
    maxAnisotropy: number,
  ): void {
    const asphaltBuf: RibbonBuffers = { positions: [], normals: [], uvs: [], indices: [] };
    const paverBuf: RibbonBuffers = { positions: [], normals: [], uvs: [], indices: [] };
    const promenadeBuf: RibbonBuffers = { positions: [], normals: [], uvs: [], indices: [] };
    const sidewalkBuf: RibbonBuffers = { positions: [], normals: [], uvs: [], indices: [] };
    const raisedSidewalkBuf: RibbonBuffers = { positions: [], normals: [], uvs: [], indices: [] };
    const whiteLineBuf: RibbonBuffers = { positions: [], normals: [], uvs: [], indices: [] };
    const yellowLineBuf: RibbonBuffers = { positions: [], normals: [], uvs: [], indices: [] };

    const isRoundaboutSkipId = (id: number): boolean =>
      id === 154464422 ||
      id === 1320610147 ||
      id === 694840182 ||
      id === 154464421 ||
      id === 694840183;

    // Splits a road polyline into contiguous sub-runs outside open parking plazas so raised curbs never block driveways
    const appendRaisedSidewalksFiltered = (
      points: readonly [number, number][],
      halfWidth: number,
      lateralOffset: number,
    ): void => {
      let run: [number, number][] = [];
      for (let i = 0; i < points.length; i++) {
        const pt = points[i];
        if (this.isInsideRoundaboutParkingOpenZone(pt[0], pt[1], roundabout)) {
          if (run.length >= 2) {
            this.appendRaisedSidewalkRibbon(
              raisedSidewalkBuf,
              run,
              halfWidth,
              lateralOffset,
              Y_RAISED_SIDEWALK,
              Y_SIDEWALK_CURB_BASE,
              SIDEWALK_TILE_METERS,
            );
          }
          run = [];
        } else {
          run.push(pt);
        }
      }
      if (run.length >= 2) {
        this.appendRaisedSidewalkRibbon(
          raisedSidewalkBuf,
          run,
          halfWidth,
          lateralOffset,
          Y_RAISED_SIDEWALK,
          Y_SIDEWALK_CURB_BASE,
          SIDEWALK_TILE_METERS,
        );
      }
    };

    for (const road of roads) {
      if (road.points.length < 2) continue;

      const y = ROAD_Y_BY_TYPE[road.type] ?? -0.013;
      const halfW = Math.max(road.width * 0.5, 2.0);

      // Seaside red-grey brick promenade walkway + raised 3D inland shop sidewalk along Bangsaen Sai 1 (Upper + Lower)
      if (road.id === 154652978 || road.id === 36817678) {
        const first = road.points[0];
        const last = road.points[road.points.length - 1];
        // Normal of appendPolylineRibbon points left of travel; determine which sign points West (seaward)
        const dirSign = last[1] - first[1] >= 0 ? 1 : -1;
        // Seaward brick promenade (3.1m wide) + Inland flat apron base + Raised 3D (+0.14m) shop sidewalk outside parking lots
        this.appendPolylineRibbon(
          promenadeBuf,
          road.points,
          1.55,
          Y_PROMENADE,
          dirSign * (halfW + 1.45),
          3.2,
        );
        this.appendPolylineRibbon(
          sidewalkBuf,
          road.points,
          1.8,
          Y_SIDEWALK,
          -dirSign * (halfW + 1.65),
          SIDEWALK_TILE_METERS,
        );
        appendRaisedSidewalksFiltered(road.points, 1.45, -dirSign * (halfW + 1.5));
      }

      // Exact split at the Bangsaen Roundabout -> Beachfront transition (`[87.3, -65.4]`):
      // Roundabout side stays asphalt; seaward beachfront side switches cleanly to brick pavers.
      if (
        road.id === ROUNDABOUT_TO_BEACH_SPLIT_ROAD_ID &&
        road.points.length > ROUNDABOUT_TO_BEACH_SPLIT_INDEX + 1
      ) {
        const paverPts = road.points.slice(0, ROUNDABOUT_TO_BEACH_SPLIT_INDEX + 1);
        const asphaltPts = road.points.slice(ROUNDABOUT_TO_BEACH_SPLIT_INDEX);
        this.appendPolylineRibbon(paverBuf, paverPts, halfW, y + 0.001, 0, PAVER_TILE_METERS);
        this.appendPolylineRibbon(asphaltBuf, asphaltPts, halfW, y, 0, ASPHALT_TILE_METERS);
        this.appendPolylineRibbon(
          sidewalkBuf,
          asphaltPts,
          halfW + 1.85,
          Y_SIDEWALK,
          0,
          SIDEWALK_TILE_METERS,
        );
        continue;
      }

      const isPaver = this.isBeachfrontPaverRoad(road);

      if (isPaver) {
        this.appendPolylineRibbon(paverBuf, road.points, halfW, y + 0.001, 0, PAVER_TILE_METERS);
      } else {
        this.appendPolylineRibbon(asphaltBuf, road.points, halfW, y, 0, ASPHALT_TILE_METERS);
      }

      // Concrete sidewalk border + 3D raised curbs (+0.14m) flanking primary/secondary/tertiary non-paver roads
      if (SIDEWALK_ROAD_TYPES.has(road.type) && !isPaver) {
        this.appendPolylineRibbon(
          sidewalkBuf,
          road.points,
          halfW + 1.85,
          Y_SIDEWALK,
          0,
          SIDEWALK_TILE_METERS,
        );
        if (!isRoundaboutSkipId(road.id) && road.id !== 36817678) {
          appendRaisedSidewalksFiltered(road.points, 1.1, halfW + 1.15);
          appendRaisedSidewalksFiltered(road.points, 1.1, -(halfW + 1.15));
        }
      }

      // On interlocking brick paver beachfront roads or short roundabout slip ramps, omit overlapping lane paint lines
      if (isPaver || road.id === 154464421 || road.id === 694840183) continue;

      const markY = y + 0.004;
      if (road.width >= 7.5) {
        const edgeOffset = halfW - 0.32;
        this.appendPolylineRibbon(whiteLineBuf, road.points, 0.075, markY, -edgeOffset, 4.0);
        this.appendPolylineRibbon(whiteLineBuf, road.points, 0.075, markY, edgeOffset, 4.0);

        if (road.oneway) {
          this.appendDashedPolylineRibbon(whiteLineBuf, road.points, 0.08, markY, 0, 4.0, 5.0);
        } else if (
          road.type === 'trunk' ||
          road.type === 'primary' ||
          road.type === 'secondary'
        ) {
          this.appendPolylineRibbon(yellowLineBuf, road.points, 0.065, markY, -0.11, 4.0);
          this.appendPolylineRibbon(yellowLineBuf, road.points, 0.065, markY, 0.11, 4.0);
        } else {
          this.appendDashedPolylineRibbon(yellowLineBuf, road.points, 0.075, markY, 0, 3.5, 4.5);
        }
      }
    }

    if (sidewalkBuf.indices.length > 0) {
      const swGeo = this.finalizeRibbonGeometry(sidewalkBuf);
      const swMesh = new THREE.Mesh(swGeo, matSet.sidewalk);
      swMesh.receiveShadow = true;
      swMesh.name = 'OsmSidewalks';
      group.add(swMesh);
      geometries.push(swGeo);
    }

    if (raisedSidewalkBuf.indices.length > 0) {
      const rswGeo = this.finalizeRibbonGeometry(raisedSidewalkBuf);
      const rswMesh = new THREE.Mesh(rswGeo, matSet.sidewalk);
      rswMesh.castShadow = false;
      rswMesh.receiveShadow = true;
      rswMesh.name = 'OsmRaisedSidewalks3D';
      group.add(rswMesh);
      geometries.push(rswGeo);
    }

    // Close the 3.71 m Bangsaen Roundabout inner gap between `bangsaen-roundabout.glb` (r=12.85m)
    // and the OSM ring road inner asphalt edge (r=14.32..16.56m) with:
    // 1) Circular inner asphalt shoulder ring (r=14.0..18.6m) meeting the OSM ring seamlessly
    // 2) Raised concrete plaza apron (r=12.4..14.8m, y=+0.12m) bridging right up to the monument curb
    // 3) 3D Black-and-White Thai curb ring (r=14.8m, h=0.17m, ~0.50m/stripe)
    if (roundabout) {
      const innerShoulderGeo = new THREE.RingGeometry(14.0, 18.6, 64);
      innerShoulderGeo.rotateX(-Math.PI / 2);
      const sPos = innerShoulderGeo.getAttribute('position');
      const sUv = innerShoulderGeo.getAttribute('uv');
      for (let i = 0; i < sPos.count; i++) {
        sUv.setXY(i, sPos.getX(i) / ASPHALT_TILE_METERS, sPos.getZ(i) / ASPHALT_TILE_METERS);
      }
      const innerShoulderMesh = new THREE.Mesh(innerShoulderGeo, matSet.asphalt);
      innerShoulderMesh.position.set(roundabout.x, -0.0045, roundabout.z);
      innerShoulderMesh.receiveShadow = true;
      innerShoulderMesh.name = 'BangsaenRoundaboutInnerAsphaltShoulder';
      group.add(innerShoulderMesh);
      geometries.push(innerShoulderGeo);

      const apronRingGeo = new THREE.RingGeometry(12.35, 14.82, 64);
      apronRingGeo.rotateX(-Math.PI / 2);
      const aPos = apronRingGeo.getAttribute('position');
      const aUv = apronRingGeo.getAttribute('uv');
      for (let i = 0; i < aPos.count; i++) {
        aUv.setXY(i, aPos.getX(i) / SIDEWALK_TILE_METERS, aPos.getZ(i) / SIDEWALK_TILE_METERS);
      }
      const apronRingMesh = new THREE.Mesh(apronRingGeo, matSet.sidewalk);
      apronRingMesh.position.set(roundabout.x, 0.12, roundabout.z);
      apronRingMesh.receiveShadow = true;
      apronRingMesh.name = 'BangsaenRoundaboutInnerConcreteApron';
      group.add(apronRingMesh);
      geometries.push(apronRingGeo);

      const curbCanvas = document.createElement('canvas');
      curbCanvas.width = 512;
      curbCanvas.height = 32;
      const cCtx = curbCanvas.getContext('2d');
      if (cCtx) {
        const stripes = 32;
        const sw = curbCanvas.width / stripes;
        for (let i = 0; i < stripes; i++) {
          cCtx.fillStyle = i % 2 === 0 ? '#eef0f2' : '#1f2228';
          cCtx.fillRect(i * sw, 0, sw + 1, curbCanvas.height);
        }
      }
      const curbTex = new THREE.CanvasTexture(curbCanvas);
      curbTex.wrapS = THREE.RepeatWrapping;
      curbTex.wrapT = THREE.ClampToEdgeWrapping;
      // 32 * 5.75 = 184 alternating stripes around 93.0m circumference (~0.505m/stripe, seamless even wrap)
      curbTex.repeat.set(5.75, 1);
      curbTex.colorSpace = THREE.SRGBColorSpace;
      curbTex.anisotropy = Math.min(8, maxAnisotropy);
      extraTextures.push(curbTex);

      const curbMat = new THREE.MeshStandardMaterial({
        map: curbTex,
        roughness: 0.78,
        metalness: 0.04,
      });
      extraMaterials.push(curbMat);

      const innerCurbGeo = new THREE.CylinderGeometry(14.8, 14.92, 0.16, 64, 1, true);
      const innerCurbMesh = new THREE.Mesh(innerCurbGeo, curbMat);
      innerCurbMesh.position.set(roundabout.x, 0.05, roundabout.z);
      innerCurbMesh.receiveShadow = true;
      innerCurbMesh.name = 'BangsaenRoundaboutInnerCurbRing';
      group.add(innerCurbMesh);
      geometries.push(innerCurbGeo);
    }

    if (promenadeBuf.indices.length > 0) {
      const promGeo = this.finalizeRibbonGeometry(promenadeBuf);
      const promMesh = new THREE.Mesh(promGeo, matSet.coastalPromenade);
      promMesh.receiveShadow = true;
      promMesh.name = 'OsmCoastalPromenade';
      group.add(promMesh);
      geometries.push(promGeo);
    }

    if (asphaltBuf.indices.length > 0) {
      const roadGeo = this.finalizeRibbonGeometry(asphaltBuf);
      const roadMesh = new THREE.Mesh(roadGeo, matSet.asphalt);
      roadMesh.receiveShadow = true;
      roadMesh.name = 'OsmRoadsAsphalt';
      group.add(roadMesh);
      geometries.push(roadGeo);
    }

    if (paverBuf.indices.length > 0) {
      const paverGeo = this.finalizeRibbonGeometry(paverBuf);
      const paverMesh = new THREE.Mesh(paverGeo, matSet.beachfrontPaver);
      paverMesh.receiveShadow = true;
      paverMesh.name = 'OsmRoadsBeachfrontPaver';
      group.add(paverMesh);
      geometries.push(paverGeo);

      // Smooth circular paver apron at the Bangsaen Sai 1 / Roundabout exit junction (70.8, -54.0)
      const cornerGeo = new THREE.CircleGeometry(6.8, 28);
      cornerGeo.rotateX(-Math.PI / 2);
      const uvAttr = cornerGeo.getAttribute('uv');
      const posAttr = cornerGeo.getAttribute('position');
      for (let i = 0; i < posAttr.count; i++) {
        uvAttr.setXY(i, posAttr.getX(i) / PAVER_TILE_METERS, posAttr.getZ(i) / PAVER_TILE_METERS);
      }
      const cornerMesh = new THREE.Mesh(cornerGeo, matSet.beachfrontPaver);
      cornerMesh.position.set(70.8, (ROAD_Y_BY_TYPE.tertiary ?? -0.004) + 0.0005, -54.0);
      cornerMesh.receiveShadow = true;
      cornerMesh.name = 'OsmBeachfrontCornerApron';
      group.add(cornerMesh);
      geometries.push(cornerGeo);
    }

    if (whiteLineBuf.indices.length > 0) {
      const whiteGeo = this.finalizeRibbonGeometry(whiteLineBuf);
      const whiteMesh = new THREE.Mesh(whiteGeo, matSet.roadMarkingWhite);
      whiteMesh.receiveShadow = true;
      whiteMesh.name = 'OsmRoadMarkingsWhite';
      group.add(whiteMesh);
      geometries.push(whiteGeo);
    }

    if (yellowLineBuf.indices.length > 0) {
      const yellowGeo = this.finalizeRibbonGeometry(yellowLineBuf);
      const yellowMesh = new THREE.Mesh(yellowGeo, matSet.roadMarkingYellow);
      yellowMesh.receiveShadow = true;
      yellowMesh.name = 'OsmRoadMarkingsYellow';
      group.add(yellowMesh);
      geometries.push(yellowGeo);
    }
  }

  /**
   * Builds mitered continuous road/beach ribbons with true metric UVs
   * (`u = width / tileMeters`, `v = distance / tileMeters`) so textures never stretch.
   */
  private static appendPolylineRibbon(
    buf: RibbonBuffers,
    points: readonly [number, number][],
    halfWidth: number,
    y: number,
    lateralOffset: number,
    uvTileMeters: number,
  ): void {
    const n = points.length;
    if (n < 2) return;

    const baseVertex = buf.positions.length / 3;
    const uSpan = (halfWidth * 2) / Math.max(uvTileMeters, 0.5);
    let dist = 0;

    for (let i = 0; i < n; i++) {
      const curr = points[i];
      if (i > 0) {
        dist += Math.hypot(curr[0] - points[i - 1][0], curr[1] - points[i - 1][1]);
      }

      let nx = 0;
      let nz = 0;
      let miterScale = 1;

      if (i === 0) {
        const dx = points[1][0] - curr[0];
        const dz = points[1][1] - curr[1];
        const len = Math.hypot(dx, dz) || 1;
        nx = -dz / len;
        nz = dx / len;
      } else if (i === n - 1) {
        const dx = curr[0] - points[n - 2][0];
        const dz = curr[1] - points[n - 2][1];
        const len = Math.hypot(dx, dz) || 1;
        nx = -dz / len;
        nz = dx / len;
      } else {
        const dx1 = curr[0] - points[i - 1][0];
        const dz1 = curr[1] - points[i - 1][1];
        const len1 = Math.hypot(dx1, dz1) || 1;
        const n1x = -dz1 / len1;
        const n1z = dx1 / len1;

        const dx2 = points[i + 1][0] - curr[0];
        const dz2 = points[i + 1][1] - curr[1];
        const len2 = Math.hypot(dx2, dz2) || 1;
        const n2x = -dz2 / len2;
        const n2z = dx2 / len2;

        const bx = n1x + n2x;
        const bz = n1z + n2z;
        const bLen = Math.hypot(bx, bz);
        if (bLen > 0.001) {
          nx = bx / bLen;
          nz = bz / bLen;
          const dot = nx * n1x + nz * n1z;
          miterScale = Math.min(1 / Math.max(dot, 0.35), 1.8);
        } else {
          nx = n1x;
          nz = n1z;
        }
      }

      const cx = curr[0] + nx * lateralOffset * miterScale;
      const cz = curr[1] + nz * lateralOffset * miterScale;
      const offX = nx * halfWidth * miterScale;
      const offZ = nz * halfWidth * miterScale;
      const vCoord = dist / Math.max(uvTileMeters, 0.5);

      buf.positions.push(cx - offX, y, cz - offZ);
      buf.normals.push(0, 1, 0);
      buf.uvs.push(0, vCoord);

      buf.positions.push(cx + offX, y, cz + offZ);
      buf.normals.push(0, 1, 0);
      buf.uvs.push(uSpan, vCoord);

      if (i > 0) {
        const v0 = baseVertex + (i - 1) * 2;
        const v1 = v0 + 1;
        const v2 = baseVertex + i * 2;
        const v3 = v2 + 1;
        buf.indices.push(v0, v1, v2);
        buf.indices.push(v1, v3, v2);
      }
    }
  }

  /**
   * Builds a 3D raised sidewalk ribbon (`topY = +0.14 m`) with left & right vertical curb walls
   * dropping down to `baseY = -0.032 m` so roadside edges have crisp physical depth beside tires.
   */
  private static appendRaisedSidewalkRibbon(
    buf: RibbonBuffers,
    points: readonly [number, number][],
    halfWidth: number,
    lateralOffset: number,
    topY: number,
    baseY: number,
    uvTileMeters: number,
  ): void {
    const n = points.length;
    if (n < 2) return;

    const uSpan = (halfWidth * 2) / Math.max(uvTileMeters, 0.5);
    const curbH = topY - baseY;
    const vCurb = curbH / Math.max(uvTileMeters, 0.5);

    const leftX: number[] = [];
    const leftZ: number[] = [];
    const rightX: number[] = [];
    const rightZ: number[] = [];
    const normX: number[] = [];
    const normZ: number[] = [];
    const dists: number[] = [];
    let dist = 0;

    for (let i = 0; i < n; i++) {
      const curr = points[i];
      if (i > 0) dist += Math.hypot(curr[0] - points[i - 1][0], curr[1] - points[i - 1][1]);
      dists.push(dist);

      let nx = 0;
      let nz = 0;
      let miterScale = 1;
      if (i === 0) {
        const dx = points[1][0] - curr[0];
        const dz = points[1][1] - curr[1];
        const len = Math.hypot(dx, dz) || 1;
        nx = -dz / len;
        nz = dx / len;
      } else if (i === n - 1) {
        const dx = curr[0] - points[n - 2][0];
        const dz = curr[1] - points[n - 2][1];
        const len = Math.hypot(dx, dz) || 1;
        nx = -dz / len;
        nz = dx / len;
      } else {
        const dx1 = curr[0] - points[i - 1][0];
        const dz1 = curr[1] - points[i - 1][1];
        const len1 = Math.hypot(dx1, dz1) || 1;
        const n1x = -dz1 / len1;
        const n1z = dx1 / len1;

        const dx2 = points[i + 1][0] - curr[0];
        const dz2 = points[i + 1][1] - curr[1];
        const len2 = Math.hypot(dx2, dz2) || 1;
        const n2x = -dz2 / len2;
        const n2z = dx2 / len2;

        const bx = n1x + n2x;
        const bz = n1z + n2z;
        const bLen = Math.hypot(bx, bz);
        if (bLen > 0.001) {
          nx = bx / bLen;
          nz = bz / bLen;
          miterScale = Math.min(1 / Math.max(nx * n1x + nz * n1z, 0.35), 1.8);
        } else {
          nx = n1x;
          nz = n1z;
        }
      }

      const cx = curr[0] + nx * lateralOffset * miterScale;
      const cz = curr[1] + nz * lateralOffset * miterScale;
      const ox = nx * halfWidth * miterScale;
      const oz = nz * halfWidth * miterScale;
      leftX.push(cx - ox);
      leftZ.push(cz - oz);
      rightX.push(cx + ox);
      rightZ.push(cz + oz);
      normX.push(nx);
      normZ.push(nz);
    }

    // 1. Top flat walkway deck (normal +Y)
    const topBase = buf.positions.length / 3;
    for (let i = 0; i < n; i++) {
      const v = dists[i] / Math.max(uvTileMeters, 0.5);
      buf.positions.push(leftX[i], topY, leftZ[i], rightX[i], topY, rightZ[i]);
      buf.normals.push(0, 1, 0, 0, 1, 0);
      buf.uvs.push(0, v, uSpan, v);
      if (i > 0) {
        const v0 = topBase + (i - 1) * 2;
        buf.indices.push(v0, v0 + 1, v0 + 2, v0 + 1, v0 + 3, v0 + 2);
      }
    }

    // 2. Left curb wall (normal -n)
    const leftBase = buf.positions.length / 3;
    for (let i = 0; i < n; i++) {
      const v = dists[i] / Math.max(uvTileMeters, 0.5);
      buf.positions.push(leftX[i], baseY, leftZ[i], leftX[i], topY, leftZ[i]);
      buf.normals.push(-normX[i], 0, -normZ[i], -normX[i], 0, -normZ[i]);
      buf.uvs.push(0, v, vCurb, v);
      if (i > 0) {
        const v0 = leftBase + (i - 1) * 2;
        buf.indices.push(v0, v0 + 1, v0 + 2, v0 + 1, v0 + 3, v0 + 2);
      }
    }

    // 3. Right curb wall (normal +n)
    const rightBase = buf.positions.length / 3;
    for (let i = 0; i < n; i++) {
      const v = dists[i] / Math.max(uvTileMeters, 0.5);
      buf.positions.push(rightX[i], topY, rightZ[i], rightX[i], baseY, rightZ[i]);
      buf.normals.push(normX[i], 0, normZ[i], normX[i], 0, normZ[i]);
      buf.uvs.push(0, v, vCurb, v);
      if (i > 0) {
        const v0 = rightBase + (i - 1) * 2;
        buf.indices.push(v0, v0 + 1, v0 + 2, v0 + 1, v0 + 3, v0 + 2);
      }
    }
  }

  private static appendDashedPolylineRibbon(
    buf: RibbonBuffers,
    points: readonly [number, number][],
    halfWidth: number,
    y: number,
    lateralOffset: number,
    dashLen: number,
    gapLen: number,
  ): void {
    const cycle = dashLen + gapLen;
    let phase = 0;

    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.2) continue;

      const ux = dx / segLen;
      const uz = dz / segLen;
      let cursor = 0;

      while (cursor < segLen) {
        const mod = phase % cycle;
        if (mod < dashLen) {
          const run = Math.min(dashLen - mod, segLen - cursor);
          if (run > 0.35) {
            const p0: [number, number] = [a[0] + ux * cursor, a[1] + uz * cursor];
            const p1: [number, number] = [
              a[0] + ux * (cursor + run),
              a[1] + uz * (cursor + run),
            ];
            this.appendPolylineRibbon(buf, [p0, p1], halfWidth, y, lateralOffset, 4.0);
          }
          cursor += run;
          phase += run;
        } else {
          const skip = Math.min(cycle - mod, segLen - cursor);
          cursor += skip;
          phase += skip;
        }
      }
    }
  }

  private static finalizeRibbonGeometry(buf: RibbonBuffers): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(buf.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(buf.normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uvs, 2));
    geo.setIndex(buf.indices);
    geo.computeBoundingSphere();
    return geo;
  }

  private static buildWaterAndBeachGeometry(
    data: OsmMapData,
    localCoast: readonly [number, number][],
    matSet: WorldMaterialSet,
    group: THREE.Group,
    geometries: THREE.BufferGeometry[],
  ): void {
    if (localCoast.length >= 2) {
      const westEdge = data.meta.bounds.minX - 4500;
      const northEdge = Math.min(data.meta.bounds.minZ, localCoast[0][1]) - 3000;
      const southEdge =
        Math.max(data.meta.bounds.maxZ, localCoast[localCoast.length - 1][1]) + 3000;

      const seaShape = new THREE.Shape();
      seaShape.moveTo(westEdge, -northEdge);
      seaShape.lineTo(localCoast[0][0], -northEdge);
      for (const [x, z] of localCoast) {
        seaShape.lineTo(x, -z);
      }
      seaShape.lineTo(localCoast[localCoast.length - 1][0], -southEdge);
      seaShape.lineTo(westEdge, -southEdge);
      seaShape.closePath();

      const seaGeo = new THREE.ShapeGeometry(seaShape);
      seaGeo.rotateX(-Math.PI / 2);

      const seaMesh = new THREE.Mesh(seaGeo, matSet.water);
      seaMesh.position.y = Y_OCEAN;
      seaMesh.name = 'OsmOceanSea';
      group.add(seaMesh);
      geometries.push(seaGeo);

      // Golden sand beach apron strictly on Bangsaen Beach (North of Wonnapha seawall transition `z <= -28`),
      // while Wonnapha (`z >= -34`) transitions to weathered rocky coastal base beneath seawall & granite boulders!
      const sandRibbonBuf: RibbonBuffers = {
        positions: [],
        normals: [],
        uvs: [],
        indices: [],
      };
      const wonnaphaRockBaseBuf: RibbonBuffers = {
        positions: [],
        normals: [],
        uvs: [],
        indices: [],
      };

      const northCoast = localCoast.filter(([, z]) => z <= -24);
      const southCoast = localCoast.filter(([, z]) => z >= -36);
      if (northCoast.length >= 2) {
        this.appendPolylineRibbon(sandRibbonBuf, northCoast, 22, Y_BEACH_APRON, -15.5, SAND_TILE_METERS);
      }
      if (southCoast.length >= 2) {
        this.appendPolylineRibbon(wonnaphaRockBaseBuf, southCoast, 18, Y_BEACH_POLY + 0.002, -13.0, 8.0);
      }

      // Bridge wider sand stretch on Upper Bangsaen (`36817678`, where road sits 70–105m from coastline)
      // so zero urban green grass ever peeks between the seaside promenade and the ocean.
      const upperBeachRoad = data.roads.find((r) => r.id === 36817678);
      if (upperBeachRoad && upperBeachRoad.points.length >= 2) {
        const first = upperBeachRoad.points[0];
        const last = upperBeachRoad.points[upperBeachRoad.points.length - 1];
        const seaSign = last[1] - first[1] >= 0 ? 1 : -1;
        this.appendPolylineRibbon(
          sandRibbonBuf,
          upperBeachRoad.points,
          44,
          Y_BEACH_APRON - 0.001,
          seaSign * 42,
          SAND_TILE_METERS,
        );
      }

      if (sandRibbonBuf.indices.length > 0) {
        const coastSandGeo = this.finalizeRibbonGeometry(sandRibbonBuf);
        const coastSandMesh = new THREE.Mesh(coastSandGeo, matSet.beachSand);
        coastSandMesh.receiveShadow = true;
        coastSandMesh.name = 'OsmCoastlineSandApron';
        group.add(coastSandMesh);
        geometries.push(coastSandGeo);
      }

      if (wonnaphaRockBaseBuf.indices.length > 0) {
        const rockBaseGeo = this.finalizeRibbonGeometry(wonnaphaRockBaseBuf);
        const rockBaseMesh = new THREE.Mesh(rockBaseGeo, matSet.commercialPlaza);
        rockBaseMesh.receiveShadow = true;
        rockBaseMesh.name = 'OsmWonnaphaCoastalEmbankment';
        group.add(rockBaseMesh);
        geometries.push(rockBaseGeo);
      }

      // Soft feathered alpha-gradient wave-foam ribbon (uvTileMeters === halfWidth*2 => u in [0, 1])
      const foamBuf: RibbonBuffers = {
        positions: [],
        normals: [],
        uvs: [],
        indices: [],
      };
      this.appendPolylineRibbon(foamBuf, localCoast, 3.2, Y_FOAM, 0.8, 6.4);
      if (foamBuf.indices.length > 0) {
        const foamGeo = this.finalizeRibbonGeometry(foamBuf);
        const foamMesh = new THREE.Mesh(foamGeo, matSet.shorelineFoam);
        foamMesh.name = 'OsmShorelineFoam';
        group.add(foamMesh);
        geometries.push(foamGeo);
      }
    }

    // Explicit OSM `natural=beach` polygons with world-space metric UVs
    const beachGeo = this.mergePolygons(data.beaches, Y_BEACH_POLY, SAND_TILE_METERS);
    if (beachGeo) {
      const beachMesh = new THREE.Mesh(beachGeo, matSet.beachSand);
      beachMesh.receiveShadow = true;
      beachMesh.name = 'OsmBeaches';
      group.add(beachMesh);
      geometries.push(beachGeo);
    }

    // Inland `natural=water` polygons
    const waterPolyGeo = this.mergePolygons(data.waters, Y_INLAND_WATER, 16.0);
    if (waterPolyGeo) {
      const waterPolyMesh = new THREE.Mesh(waterPolyGeo, matSet.water);
      waterPolyMesh.name = 'OsmInlandWater';
      group.add(waterPolyMesh);
      geometries.push(waterPolyGeo);
    }
  }

  private static mergePolygons(
    polygons: readonly (readonly [number, number][])[],
    y: number,
    uvTileMeters: number,
  ): THREE.BufferGeometry | null {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const invTile = 1 / Math.max(uvTileMeters, 0.5);

    for (const poly of polygons) {
      if (poly.length < 3) continue;

      const shape = new THREE.Shape();
      shape.moveTo(poly[0][0], -poly[0][1]);
      for (let i = 1; i < poly.length; i++) {
        shape.lineTo(poly[i][0], -poly[i][1]);
      }
      shape.closePath();

      let shapeGeo: THREE.ShapeGeometry;
      try {
        shapeGeo = new THREE.ShapeGeometry(shape);
      } catch {
        continue;
      }
      shapeGeo.rotateX(-Math.PI / 2);

      const posAttr = shapeGeo.getAttribute('position');
      const idxAttr = shapeGeo.getIndex();
      if (!posAttr || posAttr.count < 3) {
        shapeGeo.dispose();
        continue;
      }

      const base = positions.length / 3;
      for (let i = 0; i < posAttr.count; i++) {
        const px = posAttr.getX(i);
        const pz = posAttr.getZ(i);
        positions.push(px, y, pz);
        normals.push(0, 1, 0);
        uvs.push(px * invTile, pz * invTile);
      }

      if (idxAttr) {
        for (let i = 0; i < idxAttr.count; i++) {
          indices.push(base + idxAttr.getX(i));
        }
      } else {
        for (let i = 0; i < posAttr.count; i++) {
          indices.push(base + i);
        }
      }

      shapeGeo.dispose();
    }

    if (indices.length === 0) return null;

    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    merged.setIndex(indices);
    merged.computeBoundingSphere();
    return merged;
  }

  private static hash2D(x: number, y: number): number {
    const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
    return v - Math.floor(v);
  }
}
