import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { LightingPreset } from '../core/LightingPresets';
import { createCoastalWaterMaterial } from './CoastalWaterShader';

export interface WorldMaterialSet {
  asphalt: THREE.MeshStandardMaterial;
  beachfrontPaver: THREE.MeshStandardMaterial;
  coastalPromenade: THREE.MeshStandardMaterial;
  sidewalk: THREE.MeshStandardMaterial;
  roadMarkingWhite: THREE.MeshStandardMaterial;
  roadMarkingYellow: THREE.MeshStandardMaterial;
  beachSand: THREE.MeshStandardMaterial;
  shorelineFoam: THREE.MeshStandardMaterial;
  urbanGround: THREE.MeshStandardMaterial;
  commercialPlaza: THREE.MeshStandardMaterial;
  leisurePark: THREE.MeshStandardMaterial;
  /** 8 cohesive Bangsaen coastal shophouse material arrays ([side, side, roof, roof, side, side]) */
  shophouseVariants: readonly THREE.Material[][];
  water: THREE.ShaderMaterial;
  dispose: () => void;
}

const PBR_PATHS = {
  asphalt: {
    diffuse: '/textures/asphalt/diffuse.jpg',
    normal: '/textures/asphalt/normal.jpg',
    roughness: '/textures/asphalt/roughness.jpg',
  },
  beachGlb: '/models/beach_001.glb',
  dracoDecoderPath: '/draco/',
} as const;

// Scales 14m world-space OSM beach UVs so each seamless beach_001 tile covers ~6.4m x 6.4m
const BEACH_GLB_UV_REPEAT = 2.2;

/**
 * Decoupled PBR Material & Texture Factory for the Bangsaen OSM world.
 * Separates all surface textures/materials cleanly from OSM Base Geometry:
 * - Loads real CC0 1K PBR textures from `public/textures/` (`RepeatWrapping`, anisotropic filtering)
 * - Immediately mounts high-detail procedural Canvas PBR textures as zero-latency fallback
 *   and cleanly swaps & disposes fallback maps once external textures finish loading.
 */
export function createWorldMaterialSet(
  maxAnisotropy: number,
  initialPreset: LightingPreset,
): WorldMaterialSet {
  const ownedTextures = new Set<THREE.Texture>();
  const ownedMaterials: THREE.Material[] = [];
  let disposed = false;

  const trackTex = <T extends THREE.Texture>(t: T): T => {
    ownedTextures.add(t);
    return t;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMaterials.push(m);
    return m;
  };

  const textureLoader = new THREE.TextureLoader();

  const tryUpgradeTexture = (
    url: string,
    srgb: boolean,
    repeatX: number,
    repeatY: number,
    onLoaded: (tex: THREE.Texture) => void,
  ): void => {
    textureLoader.load(
      url,
      (tex) => {
        if (disposed) {
          tex.dispose();
          return;
        }
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(repeatX, repeatY);
        if (srgb) {
          tex.colorSpace = THREE.SRGBColorSpace;
        }
        tex.anisotropy = Math.min(16, maxAnisotropy);
        tex.needsUpdate = true;
        ownedTextures.add(tex);
        onLoaded(tex);
      },
      undefined,
      () => {
        // Keep procedural fallback texture active cleanly if file is absent
      },
    );
  };

  // 1. Road Asphalt PBR (metric UV = 1 tile per 6m x 6m, RepeatWrapping)
  const fallbackAsphalt = createProceduralAsphaltMaps(maxAnisotropy);
  trackTex(fallbackAsphalt.map);
  trackTex(fallbackAsphalt.roughnessMap);
  trackTex(fallbackAsphalt.bumpMap);

  const asphalt = trackMat(
    new THREE.MeshStandardMaterial({
      map: fallbackAsphalt.map,
      roughnessMap: fallbackAsphalt.roughnessMap,
      bumpMap: fallbackAsphalt.bumpMap,
      bumpScale: 0.032,
      color: 0xffffff,
      roughness: 0.94,
      metalness: 0.08,
      envMapIntensity: 1.28,
      // Subtle polygon offset prevents any grazing-angle intersection Z-fighting
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );

  tryUpgradeTexture(PBR_PATHS.asphalt.diffuse, true, 1, 1, (tex) => {
    const old = asphalt.map;
    asphalt.map = tex;
    asphalt.needsUpdate = true;
    if (old && ownedTextures.has(old)) {
      ownedTextures.delete(old);
      old.dispose();
    }
  });
  tryUpgradeTexture(PBR_PATHS.asphalt.normal, false, 1, 1, (tex) => {
    const oldBump = asphalt.bumpMap;
    asphalt.bumpMap = null;
    asphalt.normalMap = tex;
    asphalt.normalScale.set(0.85, 0.85);
    asphalt.needsUpdate = true;
    if (oldBump && ownedTextures.has(oldBump)) {
      ownedTextures.delete(oldBump);
      oldBump.dispose();
    }
  });
  tryUpgradeTexture(PBR_PATHS.asphalt.roughness, false, 1, 1, (tex) => {
    const old = asphalt.roughnessMap;
    asphalt.roughnessMap = tex;
    asphalt.needsUpdate = true;
    if (old && ownedTextures.has(old)) {
      ownedTextures.delete(old);
      old.dispose();
    }
  });

  // 1B. Lower Bangsaen / Wonnapha Interlocking Brick Paver Road PBR
  // (Warm sunlit sandy-grey cobblestone blocks matching Bangsaen Sai 1 promenade)
  const paverMaps = createBeachfrontPaverMaps(maxAnisotropy);
  trackTex(paverMaps.map);
  trackTex(paverMaps.bumpMap);
  trackTex(paverMaps.roughnessMap);

  const beachfrontPaver = trackMat(
    new THREE.MeshStandardMaterial({
      map: paverMaps.map,
      bumpMap: paverMaps.bumpMap,
      bumpScale: 0.028,
      roughnessMap: paverMaps.roughnessMap,
      color: 0xffffff,
      roughness: 0.94,
      metalness: 0.05,
      envMapIntensity: 0.82,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );

  // 2. Concrete Sidewalk / Curb Strip Material
  const sidewalkTex = trackTex(createSidewalkTexture(maxAnisotropy));
  const sidewalk = trackMat(
    new THREE.MeshStandardMaterial({
      map: sidewalkTex,
      color: 0xd9d4ca,
      roughness: 0.9,
      metalness: 0.02,
      envMapIntensity: 0.34,
    }),
  );

  // 2B. Bangsaen Seaside Brick-Tile Promenade Walkway (warm terracotta-grey sidewalk along the palms)
  const promenadeTex = trackTex(createCoastalPromenadeTexture(maxAnisotropy));
  const coastalPromenade = trackMat(
    new THREE.MeshStandardMaterial({
      map: promenadeTex,
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0.02,
      envMapIntensity: 0.3,
    }),
  );

  // 3. Road Lane Markings
  const roadMarkingWhite = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf0f2f5,
      roughness: 0.72,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );

  const roadMarkingYellow = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xeac04a,
      roughness: 0.72,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );

  // 4. Bangsaen Beach Sand PBR (instant procedural fallback upgraded cleanly from `/models/beach_001.glb`)
  const bangSaenSand = createProceduralSandMaps(maxAnisotropy);
  trackTex(bangSaenSand.map);
  trackTex(bangSaenSand.bumpMap);
  trackTex(bangSaenSand.roughnessMap);

  const beachSand = trackMat(
    new THREE.MeshStandardMaterial({
      map: bangSaenSand.map,
      bumpMap: bangSaenSand.bumpMap,
      bumpScale: 0.016,
      roughnessMap: bangSaenSand.roughnessMap,
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.0,
      envMapIntensity: 0.25,
    }),
  );

  // Extract Color (`map`), `normalMap`, and `roughnessMap` from optimized Draco GLB (`/models/beach_001.glb`)
  let activeDracoLoader: DRACOLoader | null = null;
  const loadBeachTexturesFromGlb = async (): Promise<void> => {
    try {
      const response = await fetch(PBR_PATHS.beachGlb);
      const contentType = response.headers.get('content-type') ?? '';
      if (!response.ok || contentType.includes('text/html')) return;
      const arrayBuffer = await response.arrayBuffer();
      if (disposed) return;

      const dracoLoader = new DRACOLoader();
      dracoLoader.setDecoderPath(PBR_PATHS.dracoDecoderPath);
      activeDracoLoader = dracoLoader;

      let gltf: { scene: THREE.Group };
      try {
        const gltfLoader = new GLTFLoader();
        gltfLoader.setDRACOLoader(dracoLoader);

        gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
          gltfLoader.parse(arrayBuffer, '', resolve, reject);
        });
      } finally {
        dracoLoader.dispose();
        if (activeDracoLoader === dracoLoader) activeDracoLoader = null;
      }

      let sourceMat: THREE.MeshStandardMaterial | null = null;
      gltf.scene.traverse((obj) => {
        if (sourceMat || !(obj instanceof THREE.Mesh)) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m instanceof THREE.MeshStandardMaterial && m.map) {
            sourceMat = m;
            break;
          }
        }
      });

      const adopted = new Set<THREE.Texture>();
      if (!disposed && sourceMat) {
        const stdMat: THREE.MeshStandardMaterial = sourceMat;
        const configureSandTex = (tex: THREE.Texture, srgb: boolean): void => {
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          tex.repeat.set(BEACH_GLB_UV_REPEAT, BEACH_GLB_UV_REPEAT);
          tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          tex.anisotropy = Math.min(16, maxAnisotropy);
          tex.needsUpdate = true;
          ownedTextures.add(tex);
          adopted.add(tex);
        };

        const replaceTex = (oldTex: THREE.Texture | null): void => {
          if (oldTex && ownedTextures.has(oldTex) && !adopted.has(oldTex)) {
            ownedTextures.delete(oldTex);
            oldTex.dispose();
          }
        };

        if (stdMat.map) {
          const oldMap = beachSand.map;
          configureSandTex(stdMat.map, true);
          beachSand.map = stdMat.map;
          replaceTex(oldMap);
        }

        if (stdMat.normalMap) {
          const oldBump = beachSand.bumpMap;
          const oldNorm = beachSand.normalMap;
          configureSandTex(stdMat.normalMap, false);
          beachSand.bumpMap = null;
          beachSand.normalMap = stdMat.normalMap;
          beachSand.normalScale.set(0.75, 0.75);
          replaceTex(oldBump);
          replaceTex(oldNorm);
        }

        if (stdMat.roughnessMap) {
          const oldRough = beachSand.roughnessMap;
          configureSandTex(stdMat.roughnessMap, false);
          beachSand.roughnessMap = stdMat.roughnessMap;
          replaceTex(oldRough);
        }

        // Matte natural dry beach sand (0.85–0.95 range, zero plastic sheen)
        beachSand.roughness = 0.92;
        beachSand.metalness = 0.0;
        beachSand.needsUpdate = true;
      }

      // Free temporary GLB geometries, materials, and any non-adopted textures cleanly
      gltf.scene.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          for (const val of Object.values(m)) {
            if (val instanceof THREE.Texture && !adopted.has(val)) {
              val.dispose();
            }
          }
          m.dispose();
        }
      });
    } catch {
      // Keep clean procedural sand fallback active if GLB or decoder is absent
    }
  };
  void loadBeachTexturesFromGlb();

  // 5. Soft Feathered Organic Shoreline Wave Foam (zero hard-edged white stripe)
  const foamTex = trackTex(createShorelineFoamTexture(maxAnisotropy));
  const shorelineFoam = trackMat(
    new THREE.MeshStandardMaterial({
      map: foamTex,
      alphaMap: foamTex,
      color: 0xf7fbfc,
      roughness: 0.85,
      metalness: 0.0,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );

  // 6. Matte Urban Concrete / Coastal Earth Ground
  const groundMaps = createMatteUrbanGroundMaps(maxAnisotropy);
  trackTex(groundMaps.map);
  trackTex(groundMaps.roughnessMap);

  const urbanGround = trackMat(
    new THREE.MeshStandardMaterial({
      map: groundMaps.map,
      roughnessMap: groundMaps.roughnessMap,
      color: 0xffffff,
      roughness: 1.0,
      metalness: 0.0,
      envMapIntensity: 0.24,
    }),
  );

  // 6B. OSM Commercial / Retail Plaza & Leisure Park Surfaces
  const commercialPlaza = trackMat(
    new THREE.MeshStandardMaterial({
      map: sidewalkTex,
      color: 0xc9c3b8,
      roughness: 0.92,
      metalness: 0.0,
      envMapIntensity: 0.24,
    }),
  );

  const leisurePark = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x6f8b5e,
      roughness: 0.96,
      metalness: 0.0,
      envMapIntensity: 0.18,
    }),
  );

  // 6C. Cohesive Bangsaen Coastal Shophouse Facade Materials (windows, roller shutters, striped awnings)
  const roofTex = trackTex(createBuildingRoofTexture(maxAnisotropy));
  const buildingRoofMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: roofTex,
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0.02,
      envMapIntensity: 0.26,
    }),
  );

  const facadeConfigs: readonly CoastalFacadeStyle[] = [
    {
      wallHex: '#efe6d5',
      trimHex: '#dfd4be',
      awningPrimary: '#24738a',
      awningSecondary: '#f4f2ec',
      signBandHex: '#1f4e5f',
      floors: 2,
      seed: 101,
      variantKind: 'shophouse',
    },
    {
      wallHex: '#d7e6ea',
      trimHex: '#eef5f7',
      awningPrimary: '#2d4c6e',
      awningSecondary: '#f6f6f4',
      signBandHex: '#263f59',
      floors: 2,
      seed: 202,
      variantKind: 'shophouse',
    },
    {
      wallHex: '#ecd8c4',
      trimHex: '#f6ede2',
      awningPrimary: '#c05a46',
      awningSecondary: '#f7f1e6',
      signBandHex: '#6c3c32',
      floors: 3,
      seed: 303,
      variantKind: 'hotel',
    },
    {
      wallHex: '#f2f0ea',
      trimHex: '#8d6746',
      awningPrimary: '#2e6b54',
      awningSecondary: '#f4f3ee',
      signBandHex: '#593e29',
      floors: 2,
      seed: 404,
      variantKind: 'cafe',
    },
    {
      wallHex: '#f2e5b8',
      trimHex: '#e2d29b',
      awningPrimary: '#2a6b48',
      awningSecondary: '#f8f5ec',
      signBandHex: '#a3322a',
      floors: 2,
      seed: 505,
      variantKind: 'heritage',
    },
    {
      wallHex: '#d5d2cc',
      trimHex: '#575552',
      awningPrimary: '#363b42',
      awningSecondary: '#d8cfc4',
      signBandHex: '#2c2f33',
      floors: 3,
      seed: 606,
      variantKind: 'cafe',
    },
    {
      wallHex: '#f4eee2',
      trimHex: '#dcd5c7',
      awningPrimary: '#1f7a4c',
      awningSecondary: '#e87a24',
      signBandHex: '#185c3a',
      floors: 2,
      seed: 707,
      variantKind: 'mart',
    },
    {
      wallHex: '#dfebe4',
      trimHex: '#f0f5f2',
      awningPrimary: '#cc5847',
      awningSecondary: '#f7f4ec',
      signBandHex: '#2c5b6e',
      floors: 3,
      seed: 808,
      variantKind: 'hotel',
    },
  ];

  const shophouseVariants: THREE.Material[][] = facadeConfigs.map((cfg) => {
    const maps = createCoastalFacadeMaps(cfg, maxAnisotropy);
    trackTex(maps.map);
    trackTex(maps.roughnessMap);
    const sideMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: maps.map,
        roughnessMap: maps.roughnessMap,
        color: 0xffffff,
        roughness: 1.0,
        metalness: 0.04,
        envMapIntensity: 0.42,
      }),
    );
    // BoxGeometry material order: [+X, -X, +Y (roof), -Y (bottom), +Z (front), -Z (back)]
    return [sideMat, sideMat, buildingRoofMat, buildingRoofMat, sideMat, sideMat];
  });

  // 7. Moiré-free GLSL Coastal Water Shader (synced to LightingPreset & FogExp2)
  const water = trackMat(createCoastalWaterMaterial({ preset: initialPreset }));

  const dispose = (): void => {
    disposed = true;
    activeDracoLoader?.dispose();
    activeDracoLoader = null;
    for (const tex of ownedTextures) tex.dispose();
    ownedTextures.clear();
    for (const mat of ownedMaterials) mat.dispose();
  };

  return {
    asphalt,
    beachfrontPaver,
    coastalPromenade,
    sidewalk,
    roadMarkingWhite,
    roadMarkingYellow,
    beachSand,
    shorelineFoam,
    urbanGround,
    commercialPlaza,
    leisurePark,
    shophouseVariants,
    water,
    dispose,
  };
}

function createProceduralAsphaltMaps(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  if (cCtx && rCtx && bCtx) {
    cCtx.fillStyle = '#23262c';
    cCtx.fillRect(0, 0, size, size);

    rCtx.fillStyle = 'rgb(224, 224, 224)';
    rCtx.fillRect(0, 0, size, size);

    bCtx.fillStyle = 'rgb(128, 128, 128)';
    bCtx.fillRect(0, 0, size, size);

    let seed = 1337;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < 16000; i++) {
      const x = Math.floor(rand() * size);
      const y = Math.floor(rand() * size);
      const w = rand() > 0.72 ? 2 : 1;
      const h = rand() > 0.72 ? 2 : 1;
      const grit = rand();

      const cv = Math.floor(24 + grit * 34);
      cCtx.fillStyle = `rgb(${cv}, ${cv + 2}, ${cv + 5})`;
      cCtx.fillRect(x, y, w, h);

      const rv = Math.floor(150 + grit * 95);
      rCtx.fillStyle = `rgba(${rv}, ${rv}, ${rv}, 0.55)`;
      rCtx.fillRect(x, y, w, h);

      const bv = Math.floor(72 + grit * 124);
      bCtx.fillStyle = `rgb(${bv}, ${bv}, ${bv})`;
      bCtx.fillRect(x, y, w, h);
    }
  }

  const setup = (canvas: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(16, maxAnisotropy);
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: setup(colorCanvas, true),
    roughnessMap: setup(roughCanvas, false),
    bumpMap: setup(bumpCanvas, false),
  };
}

function createSidewalkTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#aba79e';
    ctx.fillRect(0, 0, size, size);

    // Subtle concrete paver expansion joints
    ctx.strokeStyle = 'rgba(65, 62, 58, 0.25)';
    ctx.lineWidth = 2;
    for (let y = 0; y < size; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }

    let seed = 4099;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 2000; i++) {
      const s = Math.floor(148 + rand() * 36);
      ctx.fillStyle = `rgba(${s}, ${s - 2}, ${s - 6}, 0.3)`;
      ctx.fillRect(Math.floor(rand() * size), Math.floor(rand() * size), 2, 2);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates high-detail 512x512 interlocking cobblestone/brick-paver PBR maps
 * ("อิฐตัวหนอน") matching Bangsaen Sai 1 / Lower Bangsaen & Wonnapha Beachfront.
 * Metric UV scale: 1 tile = 3.2m x 3.2m (RepeatWrapping).
 */
function createBeachfrontPaverMaps(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');

  if (cCtx && bCtx && rCtx) {
    // Crisp recessed mortar joints between interlocking concrete pavers
    cCtx.fillStyle = '#6f6b62';
    cCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = 'rgb(44, 44, 44)';
    bCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = 'rgb(248, 248, 248)';
    rCtx.fillRect(0, 0, size, size);

    let seed = 8821;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // Running-bond interlocking pavers (16 cols x 32 rows per 3.2m tile -> ~20cm x 10cm blocks)
    const cols = 16;
    const rows = 32;
    const bw = size / cols;
    const bh = size / rows;
    const gap = 2.6;

    for (let row = 0; row < rows; row++) {
      const stagger = (row % 2) * (bw * 0.5);
      for (let col = -1; col <= cols; col++) {
        const x = col * bw + stagger + gap * 0.5;
        const y = row * bh + gap * 0.5;
        const w = bw - gap;
        const h = bh - gap;

        const tone = rand();
        const warmShift = (rand() - 0.5) * 10;
        // Medium sunlit warm stone-grey pavers with clear contrast against bright golden beach sand
        const baseR = Math.floor(152 + tone * 28 + warmShift);
        const baseG = Math.floor(148 + tone * 26 + warmShift * 0.7);
        const baseB = Math.floor(139 + tone * 24);

        cCtx.fillStyle = `rgb(${baseR}, ${baseG}, ${baseB})`;
        cCtx.fillRect(x, y, w, h);

        // Subtle beveled top highlight & bottom shadow for crisp paver readability
        cCtx.fillStyle = 'rgba(255, 252, 244, 0.16)';
        cCtx.fillRect(x, y, w, 1.5);
        cCtx.fillStyle = 'rgba(65, 62, 56, 0.22)';
        cCtx.fillRect(x, y + h - 1.5, w, 1.5);

        const bumpVal = Math.floor(182 + tone * 34);
        bCtx.fillStyle = `rgb(${bumpVal}, ${bumpVal}, ${bumpVal})`;
        bCtx.fillRect(x + 0.5, y + 0.5, w - 1, h - 1);

        const roughVal = Math.floor(210 + tone * 30);
        rCtx.fillStyle = `rgb(${roughVal}, ${roughVal}, ${roughVal})`;
        rCtx.fillRect(x, y, w, h);
      }
    }

    // Wind-blown fine beach sand dust & light tire-track concrete grain across the pavers
    for (let i = 0; i < 12000; i++) {
      const gx = Math.floor(rand() * size);
      const gy = Math.floor(rand() * size);
      const g = rand();
      const s = Math.floor(138 + g * 50);
      cCtx.fillStyle = `rgba(${s + 6}, ${s + 2}, ${s - 6}, 0.22)`;
      cCtx.fillRect(gx, gy, 2, 2);

      const bv = Math.floor(132 + g * 72);
      bCtx.fillStyle = `rgba(${bv}, ${bv}, ${bv}, 0.25)`;
      bCtx.fillRect(gx, gy, 1, 1);
    }
  }

  const setup = (canvas: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(16, maxAnisotropy);
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: setup(colorCanvas, true),
    bumpMap: setup(bumpCanvas, false),
    roughnessMap: setup(roughCanvas, false),
  };
}

function createProceduralSandMaps(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');

  if (cCtx && bCtx && rCtx) {
    // Warm sunlit Bangsaen golden-beige beach sand (distinct from paver road, zero dark rocks)
    cCtx.fillStyle = '#d4bf98';
    cCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = 'rgb(128, 128, 128)';
    bCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = 'rgb(238, 238, 238)';
    rCtx.fillRect(0, 0, size, size);

    let seed = 5521;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // Subtle broad coastal tonal patches (dry sunlit sand vs lightly compacted sand)
    for (let i = 0; i < 42; i++) {
      const cx = rand() * size;
      const cy = rand() * size;
      const rad = 36 + rand() * 88;
      const bright = rand() > 0.45;
      const grad = cCtx.createRadialGradient(cx, cy, 4, cx, cy, rad);
      grad.addColorStop(
        0,
        bright ? 'rgba(226, 208, 174, 0.24)' : 'rgba(186, 165, 130, 0.22)',
      );
      grad.addColorStop(1, 'rgba(212, 191, 152, 0)');
      cCtx.fillStyle = grad;
      cCtx.beginPath();
      cCtx.arc(cx, cy, rad, 0, Math.PI * 2);
      cCtx.fill();
    }

    // Gentle wind-swept beach sand ripples
    for (let y = 0; y < size; y++) {
      const ripple =
        Math.sin((y / size) * Math.PI * 10) * 0.5 +
        Math.sin((y / size) * Math.PI * 22 + 1.1) * 0.25 +
        0.5;
      cCtx.fillStyle = `rgba(234, 218, 188, ${(ripple * 0.08).toFixed(3)})`;
      cCtx.fillRect(0, y, size, 1);

      const bv = Math.floor(118 + ripple * 22);
      bCtx.fillStyle = `rgb(${bv}, ${bv}, ${bv})`;
      bCtx.fillRect(0, y, size, 1);
    }

    // Fine natural quartz sand grains
    for (let i = 0; i < 20000; i++) {
      const x = Math.floor(rand() * size);
      const y = Math.floor(rand() * size);
      const g = rand();
      const r = Math.floor(194 + g * 34);
      const gr = Math.floor(174 + g * 32);
      const b = Math.floor(136 + g * 30);
      cCtx.fillStyle = `rgba(${r}, ${gr}, ${b}, 0.44)`;
      cCtx.fillRect(x, y, 2, 2);

      const bv = Math.floor(108 + g * 44);
      bCtx.fillStyle = `rgba(${bv}, ${bv}, ${bv}, 0.36)`;
      bCtx.fillRect(x, y, 1, 1);

      const rv = Math.floor(220 + g * 32);
      rCtx.fillStyle = `rgba(${rv}, ${rv}, ${rv}, 0.35)`;
      rCtx.fillRect(x, y, 2, 2);
    }
  }

  const setup = (canvas: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(16, maxAnisotropy);
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: setup(colorCanvas, true),
    bumpMap: setup(bumpCanvas, false),
    roughnessMap: setup(roughCanvas, false),
  };
}

/**
 * Soft alpha-feathered organic wave-foam texture (U = cross-shore 0..1 clamped, V = along-shore repeating).
 * Fades seamlessly to 0% alpha at both sea and beach edges so there is never a hard white band.
 */
function createShorelineFoamTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const width = 256;
  const height = 512;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const img = ctx.createImageData(width, height);
    const pixels = img.data;

    // Draw organic undulating translucent wave-wash bands along V (height)
    for (let y = 0; y < height; y++) {
      const v = (y / height) * Math.PI * 2;
      const sway1 = Math.sin(v * 2.0) * 0.08 + Math.sin(v * 5.0 + 1.3) * 0.04;
      const sway2 = Math.sin(v * 3.0 + 2.1) * 0.07 + Math.cos(v * 7.0) * 0.03;
      const center1 = 0.44 + sway1;
      const center2 = 0.62 + sway2;

      for (let x = 0; x < width; x++) {
        const u = x / (width - 1);
        const edgeFade = Math.sin(u * Math.PI);
        const edgeEnv = edgeFade * edgeFade;

        const d1 = (u - center1) / 0.16;
        const d2 = (u - center2) / 0.11;
        const band1 = Math.exp(-d1 * d1) * 0.72;
        const band2 = Math.exp(-d2 * d2) * 0.48;
        const c = Math.floor(Math.min(1, (band1 + band2) * edgeEnv) * 255);
        const idx = (y * width + x) * 4;
        pixels[idx] = c;
        pixels[idx + 1] = c;
        pixels[idx + 2] = c;
        pixels[idx + 3] = 255;
      }
    }

    ctx.putImageData(img, 0, 0);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

function createMatteUrbanGroundMaps(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');

  if (cCtx && rCtx) {
    cCtx.fillStyle = '#737969';
    cCtx.fillRect(0, 0, size, size);

    rCtx.fillStyle = 'rgb(238, 238, 238)';
    rCtx.fillRect(0, 0, size, size);

    let seed = 7919;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < 80; i++) {
      const cx = rand() * size;
      const cy = rand() * size;
      const rad = 28 + rand() * 76;
      const isConcrete = rand() > 0.48;

      const cg = cCtx.createRadialGradient(cx, cy, 4, cx, cy, rad);
      cg.addColorStop(
        0,
        isConcrete ? 'rgba(138, 134, 126, 0.28)' : 'rgba(88, 106, 74, 0.28)',
      );
      cg.addColorStop(1, 'rgba(115, 121, 105, 0)');
      cCtx.fillStyle = cg;
      cCtx.beginPath();
      cCtx.arc(cx, cy, rad, 0, Math.PI * 2);
      cCtx.fill();

      const rv = isConcrete ? 212 : 246;
      const rg = rCtx.createRadialGradient(cx, cy, 4, cx, cy, rad);
      rg.addColorStop(0, `rgba(${rv}, ${rv}, ${rv}, 0.45)`);
      rg.addColorStop(1, 'rgba(238, 238, 238, 0)');
      rCtx.fillStyle = rg;
      rCtx.beginPath();
      rCtx.arc(cx, cy, rad, 0, Math.PI * 2);
      rCtx.fill();
    }

    for (let i = 0; i < 3600; i++) {
      const x = Math.floor(rand() * size);
      const y = Math.floor(rand() * size);
      const s = Math.floor(96 + rand() * 38);
      cCtx.fillStyle = `rgba(${s}, ${s + 3}, ${s - 6}, 0.25)`;
      cCtx.fillRect(x, y, 2, 2);
    }
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(90, 90);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = Math.min(8, maxAnisotropy);
  map.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(90, 90);
  roughnessMap.anisotropy = Math.min(8, maxAnisotropy);
  roughnessMap.needsUpdate = true;

  return { map, roughnessMap };
}

interface CoastalFacadeStyle {
  readonly wallHex: string;
  readonly trimHex: string;
  readonly awningPrimary: string;
  readonly awningSecondary: string;
  readonly signBandHex: string;
  readonly floors: number;
  readonly seed: number;
  readonly variantKind?: 'shophouse' | 'cafe' | 'hotel' | 'heritage' | 'mart';
}

/**
 * Generates Bangsaen seaside brick-tile promenade texture (red-terracotta & warm grey pavers
 * matching the palm-lined beach walkway in Google Street View).
 */
function createCoastalPromenadeTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#a59e95';
    ctx.fillRect(0, 0, size, size);

    // Alternating warm coastal terracotta-rose and light concrete walkway stripes
    const bandW = size / 4;
    ctx.fillStyle = '#9e7c71';
    ctx.fillRect(bandW * 0.4, 0, bandW * 0.9, size);
    ctx.fillRect(bandW * 2.7, 0, bandW * 0.9, size);

    // Tile grid mortar joints
    ctx.strokeStyle = 'rgba(70, 64, 58, 0.28)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= size; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(size, i);
      ctx.stroke();
    }

    let seed = 6131;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 2400; i++) {
      const s = Math.floor(130 + rand() * 44);
      ctx.fillStyle = `rgba(${s + 4}, ${s}, ${s - 6}, 0.2)`;
      ctx.fillRect(Math.floor(rand() * size), Math.floor(rand() * size), 2, 2);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates weathered coastal concrete rooftop texture with parapet border & subtle stains.
 */
function createBuildingRoofTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#b4ada2';
    ctx.fillRect(0, 0, size, size);

    // Parapet wall trim around roof edge
    ctx.strokeStyle = '#d3cdc2';
    ctx.lineWidth = 14;
    ctx.strokeRect(7, 7, size - 14, size - 14);
    ctx.strokeStyle = 'rgba(75, 70, 64, 0.32)';
    ctx.lineWidth = 3;
    ctx.strokeRect(14, 14, size - 28, size - 28);

    // Subtle HVAC / rooftop maintenance box silhouette
    ctx.fillStyle = '#99948b';
    ctx.fillRect(size * 0.62, size * 0.22, size * 0.18, size * 0.16);
    ctx.strokeStyle = '#757068';
    ctx.lineWidth = 2;
    ctx.strokeRect(size * 0.62, size * 0.22, size * 0.18, size * 0.16);

    let seed = 9277;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 2000; i++) {
      const s = Math.floor(148 + rand() * 40);
      ctx.fillStyle = `rgba(${s}, ${s - 2}, ${s - 6}, 0.24)`;
      ctx.fillRect(Math.floor(rand() * size), Math.floor(rand() * size), 2, 2);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates cohesive 512x512 Bangsaen Thai coastal shophouse facade textures:
 * - Pastel/cream stucco plaster walls
 * - Ground-floor corrugated steel roller shutters (ประตูม้วน) & cafe glass shopfronts
 * - Striped beachfront fabric awnings (กันสาดผ้าใบ) with soft drop shadows
 * - Upper-floor tinted sliding windows, concrete balcony trim, and roof cornice
 */
function createCoastalFacadeMaps(
  style: CoastalFacadeStyle,
  maxAnisotropy: number,
): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');

  if (cCtx && rCtx) {
    // 1. Stucco base wall (matte plaster roughness ~0.88)
    cCtx.fillStyle = style.wallHex;
    cCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = 'rgb(228, 228, 228)';
    rCtx.fillRect(0, 0, size, size);

    // Subtle plaster grain
    let seed = style.seed * 7919;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 4500; i++) {
      const gx = Math.floor(rand() * size);
      const gy = Math.floor(rand() * size);
      const alpha = 0.04 + rand() * 0.05;
      cCtx.fillStyle = rand() > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(80,72,62,${alpha})`;
      cCtx.fillRect(gx, gy, 3, 3);
    }

    // 2. Top parapet & cornice band
    cCtx.fillStyle = style.trimHex;
    cCtx.fillRect(0, 0, size, 24);
    cCtx.fillStyle = 'rgba(65, 58, 50, 0.26)';
    cCtx.fillRect(0, 24, size, 6);

    // 3. Vertical structural shophouse pilasters (divides into 2 shop bays)
    const pilasterW = 18;
    cCtx.fillStyle = style.trimHex;
    cCtx.fillRect(0, 24, pilasterW, size - 24);
    cCtx.fillRect(size * 0.5 - pilasterW * 0.5, 24, pilasterW, size - 24);
    cCtx.fillRect(size - pilasterW, 24, pilasterW, size - 24);

    // 4. Upper floors (1 or 2 upper stories above ground shopfront)
    const groundTopY = Math.floor(size * 0.6);
    const upperFloors = Math.max(1, style.floors - 1);
    const floorH = Math.floor((groundTopY - 36) / upperFloors);

    for (let f = 0; f < upperFloors; f++) {
      const fy = 36 + f * floorH;

      // Floor concrete slab ledge & subtle drop shadow
      cCtx.fillStyle = style.trimHex;
      cCtx.fillRect(0, fy + floorH - 12, size, 12);
      cCtx.fillStyle = 'rgba(45, 42, 38, 0.22)';
      cCtx.fillRect(0, fy + floorH, size, 6);

      // 2 wide Thai shophouse window bays per floor
      for (const bayIdx of [0, 1]) {
        const bx = bayIdx === 0 ? 34 : size * 0.5 + 24;
        const bw = size * 0.5 - 58;
        const winY = fy + 14;
        const winH = Math.max(42, floorH - 36);

        // Window sunshade hood
        cCtx.fillStyle = 'rgba(45, 42, 38, 0.24)';
        cCtx.fillRect(bx - 4, winY - 4, bw + 8, 8);

        // Outer window frame
        cCtx.fillStyle = '#f4f3ef';
        cCtx.fillRect(bx, winY, bw, winH);

        // Tinted coastal glass panes (smooth specular roughness ~0.18 in roughnessMap)
        const glassGrad = cCtx.createLinearGradient(bx, winY, bx, winY + winH);
        glassGrad.addColorStop(0, '#365263');
        glassGrad.addColorStop(0.55, '#4b6c7d');
        glassGrad.addColorStop(1, '#2a3d49');
        cCtx.fillStyle = glassGrad;
        cCtx.fillRect(bx + 5, winY + 5, bw - 10, winH - 10);

        rCtx.fillStyle = 'rgb(48, 48, 48)';
        rCtx.fillRect(bx + 5, winY + 5, bw - 10, winH - 10);

        // Subtle warm interior light / curtain hint in alternating panes
        if ((f + bayIdx + style.seed) % 2 === 0) {
          cCtx.fillStyle = 'rgba(248, 224, 178, 0.18)';
          cCtx.fillRect(bx + 8, winY + 8, (bw - 16) * 0.48, winH - 16);
        }

        // Aluminum mullions (3 sliding glass sections) or traditional Thai louvered shutters
        if (style.variantKind === 'heritage') {
          cCtx.fillStyle = '#2d5c40';
          cCtx.fillRect(bx + 4, winY + 4, 24, winH - 8);
          cCtx.fillRect(bx + bw - 28, winY + 4, 24, winH - 8);
          cCtx.fillStyle = 'rgba(20, 35, 25, 0.35)';
          for (let ly = winY + 10; ly < winY + winH - 8; ly += 6) {
            cCtx.fillRect(bx + 6, ly, 20, 2);
            cCtx.fillRect(bx + bw - 26, ly, 20, 2);
          }
        } else {
          cCtx.fillStyle = '#dedbd3';
          cCtx.fillRect(bx + bw / 3, winY + 4, 4, winH - 8);
          cCtx.fillRect(bx + (bw * 2) / 3, winY + 4, 4, winH - 8);
          cCtx.fillRect(bx + 4, winY + winH * 0.62, bw - 8, 4);
        }

        // Balcony railing bars across bottom third of window + Thai outdoor AC condenser unit
        cCtx.fillStyle = style.variantKind === 'hotel' ? '#2e3338' : '#4a4e52';
        cCtx.fillRect(bx - 2, winY + winH - 22, bw + 4, 3);
        for (let rx = bx + 8; rx < bx + bw - 4; rx += 14) {
          cCtx.fillRect(rx, winY + winH - 22, 2, 22);
        }
        if ((f + bayIdx + style.seed) % 3 === 1) {
          // Wall-mounted AC outdoor unit box on corner of balcony
          const acX = bx + bw - 30;
          const acY = winY + winH - 28;
          cCtx.fillStyle = '#e5e3dc';
          cCtx.fillRect(acX, acY, 26, 20);
          cCtx.fillStyle = '#4c5258';
          cCtx.beginPath();
          cCtx.arc(acX + 10, acY + 10, 6.5, 0, Math.PI * 2);
          cCtx.fill();
        }
      }
    }

    // 5. Shopfront Sign Fascia Band above awning
    const signY = groundTopY - 2;
    const signH = 30;
    cCtx.fillStyle = style.signBandHex;
    cCtx.fillRect(14, signY, size - 28, signH);
    if (style.variantKind === 'mart') {
      // Classic Thai convenience-store tricolor accent stripe
      cCtx.fillStyle = '#d93829';
      cCtx.fillRect(14, signY + 2, size - 28, 5);
      cCtx.fillStyle = '#f28b20';
      cCtx.fillRect(14, signY + 22, size - 28, 5);
      cCtx.fillStyle = '#ffffff';
      cCtx.fillRect(44, signY + 10, 150, 9);
      cCtx.fillRect(size * 0.5 + 36, signY + 10, 140, 9);
    } else {
      cCtx.fillStyle = 'rgba(255, 250, 240, 0.82)';
      cCtx.fillRect(36, signY + 9, 132, 10);
      cCtx.fillRect(size * 0.5 + 32, signY + 9, 148, 10);
    }

    // 6. Ground-Floor Bays:
    //    - `cafe` / `mart` / `hotel`: wide sunlit glass vitrine on BOTH bays
    //    - `shophouse` / `heritage`: Left bay corrugated steel roller shutter (ประตูม้วน), Right bay glass shopfront
    const shopTopY = signY + signH + 30;
    const shopH = size - shopTopY - 8;
    const leftX = 28;
    const bayW = size * 0.5 - 46;
    const drawGlassShopBay = (bx: number, warmGlowAlpha: number): void => {
      cCtx.fillStyle = '#3b3733';
      cCtx.fillRect(bx, shopTopY, bayW, shopH);
      const cafeGrad = cCtx.createLinearGradient(bx, shopTopY, bx, shopTopY + shopH);
      cafeGrad.addColorStop(0, '#2a3e48');
      cafeGrad.addColorStop(0.5, '#3b525c');
      cafeGrad.addColorStop(1, '#263036');
      cCtx.fillStyle = cafeGrad;
      cCtx.fillRect(bx + 6, shopTopY + 6, bayW - 12, shopH - 10);
      rCtx.fillStyle = 'rgb(42, 42, 42)';
      rCtx.fillRect(bx + 6, shopTopY + 6, bayW - 12, shopH - 10);
      cCtx.fillStyle = `rgba(255, 226, 175, ${warmGlowAlpha})`;
      cCtx.fillRect(bx + 12, shopTopY + 14, bayW - 24, shopH * 0.52);
      cCtx.fillStyle = '#e8e4dc';
      cCtx.fillRect(bx + bayW * 0.52, shopTopY + 6, 4, shopH - 10);
      cCtx.fillRect(bx + bayW * 0.52 + 12, shopTopY + shopH * 0.52, 4, 24);
    };

    if (style.variantKind === 'cafe' || style.variantKind === 'mart' || style.variantKind === 'hotel') {
      drawGlassShopBay(leftX, style.variantKind === 'mart' ? 0.42 : 0.28);
    } else {
      // Left Bay — Corrugated Steel Roller Shutter (ประตูม้วน)
      cCtx.fillStyle = '#aeb4b8';
      cCtx.fillRect(leftX, shopTopY, bayW, shopH);
      rCtx.fillStyle = 'rgb(165, 165, 165)';
      rCtx.fillRect(leftX, shopTopY, bayW, shopH);
      for (let sy = shopTopY + 4; sy < shopTopY + shopH; sy += 7) {
        cCtx.fillStyle = 'rgba(55, 62, 68, 0.34)';
        cCtx.fillRect(leftX, sy, bayW, 2);
        cCtx.fillStyle = 'rgba(245, 248, 250, 0.28)';
        cCtx.fillRect(leftX, sy + 2, bayW, 2);
      }
      cCtx.fillStyle = '#6f777d';
      cCtx.fillRect(leftX, shopTopY + shopH - 10, bayW, 10);
      cCtx.fillStyle = '#474e54';
      cCtx.fillRect(leftX + bayW * 0.5 - 12, shopTopY + shopH - 22, 24, 9);
    }

    // Right Bay — Beachfront Cafe / Shop Glass Door & Display Window
    const rightX = size * 0.5 + 18;
    drawGlassShopBay(rightX, style.variantKind === 'mart' ? 0.42 : 0.26);

    // 7. Striped Coastal Fabric Awning (กันสาดผ้าใบ) across ground-floor shopfronts
    const awningY = signY + signH;
    const awningH = 38;
    // Soft cast shadow under awning
    const shadowGrad = cCtx.createLinearGradient(0, awningY + awningH, 0, awningY + awningH + 22);
    shadowGrad.addColorStop(0, 'rgba(25, 28, 32, 0.45)');
    shadowGrad.addColorStop(1, 'rgba(25, 28, 32, 0)');
    cCtx.fillStyle = shadowGrad;
    cCtx.fillRect(14, awningY + awningH, size - 28, 22);

    const stripeW = 24;
    let stripeIdx = 0;
    for (let sx = 14; sx < size - 14; sx += stripeW) {
      const w = Math.min(stripeW, size - 14 - sx);
      cCtx.fillStyle = stripeIdx % 2 === 0 ? style.awningPrimary : style.awningSecondary;
      cCtx.fillRect(sx, awningY, w, awningH);
      // Slight fabric highlight slope
      cCtx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      cCtx.fillRect(sx, awningY, w, awningH * 0.35);
      // Scalloped lower valence shade
      cCtx.fillStyle = 'rgba(30, 32, 36, 0.22)';
      cCtx.fillRect(sx, awningY + awningH - 7, w, 7);
      stripeIdx++;
    }
    rCtx.fillStyle = 'rgb(238, 238, 238)';
    rCtx.fillRect(14, awningY, size - 28, awningH);

    // 8. Ground concrete plinth / sidewalk curb base
    cCtx.fillStyle = '#9e9990';
    cCtx.fillRect(0, size - 10, size, 10);
  }

  const setup = (canvas: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(16, maxAnisotropy);
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: setup(colorCanvas, true),
    roughnessMap: setup(roughCanvas, false),
  };
}
