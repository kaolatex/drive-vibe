export type MapMode = 'osm' | 'blosm';

export const MAP_MODE_ORDER: readonly MapMode[] = ['osm', 'blosm'];

/** Default active map source (`'osm'` keeps the existing Bangsaen OSM map untouched). */
export const DEFAULT_MAP_MODE: MapMode = 'osm';

export interface BlosmSpawnConfig {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Yaw heading in radians (0 = -Z / North, positive = counter-clockwise / West). */
  readonly heading: number;
  readonly roadName: string;
}

export interface BlosmShadowRules {
  /** Mesh names matching these substrings never cast shadows (ground, roads, ocean, sand). */
  readonly disableCastKeywords: readonly string[];
  /** Mesh names matching these substrings cast shadows (buildings, palms, landmarks, props). */
  readonly castShadowKeywords: readonly string[];
  /** Mesh names matching these substrings always receive shadows (roads, terrain, sidewalks). */
  readonly receiveShadowKeywords: readonly string[];
  /** Master toggle for vertical building shadow casting (disable for very heavy Blosm exports). */
  readonly enableCastShadows: boolean;
}

export interface BlosmMapConfig {
  readonly modelPath: string;
  readonly dracoDecoderPath: string;
  /** World-space translation offset `[x, y, z]` to align Blosm roads flush with wheel plane `y = 0`. */
  readonly positionOffset: readonly [number, number, number];
  /** Euler XYZ rotation in radians `[rx, ry, rz]` to orient Blosm North/East with Three.js `-Z`/`+X`. */
  readonly rotation: readonly [number, number, number];
  /** Uniform number or per-axis `[sx, sy, sz]` scale factor. */
  readonly scale: number | readonly [number, number, number];
  /** Default vehicle spawn coordinates on the Blosm map (aligned to Bangsaen Sai 1). */
  readonly spawn: BlosmSpawnConfig;
  readonly shadows: BlosmShadowRules;
}

/**
 * Editable alignment & optimization configuration for Blender (Blosm) map exports.
 * Adjust `positionOffset`, `rotation`, and `scale` here after dropping
 * `public/models/blosm/bangsaen_blosm.glb`.
 */
export const BLOSM_MAP_CONFIG: BlosmMapConfig = {
  modelPath: '/models/blosm/bangsaen_blosm.glb',
  dracoDecoderPath: '/draco/',
  positionOffset: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: 1.0,
  spawn: {
    x: 80.97,
    y: 0,
    z: -39.19,
    heading: -2.5423,
    roadName: 'Blosm Bangsaen Spawn',
  },
  shadows: {
    disableCastKeywords: [
      'ground',
      'terrain',
      'road',
      'street',
      'highway',
      'asphalt',
      'sidewalk',
      'footway',
      'path',
      'water',
      'ocean',
      'sea',
      'beach',
      'sand',
      'plane',
      'base',
      'area',
      'park',
      'grass',
    ],
    castShadowKeywords: [
      'building',
      'roof',
      'house',
      'tower',
      'landmark',
      'monument',
      'tree',
      'palm',
      'forest',
      'lamp',
      'pole',
      'umbrella',
    ],
    receiveShadowKeywords: [
      'road',
      'street',
      'highway',
      'asphalt',
      'sidewalk',
      'footway',
      'ground',
      'terrain',
      'beach',
      'sand',
      'paver',
      'plaza',
      'floor',
      'plane',
      'base',
      'building',
    ],
    enableCastShadows: true,
  },
};
