import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { BuiltAlpineRoad } from './AlpineRoad';
import { ALPINE_ASSETS, ALPINE_PALETTE, ALPINE_ROAD_CONFIG } from './types';

// --- Fast Deterministic 2D Value Noise & FBM ---
function hash2(ix: number, iz: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = smoothstep(x - ix);
  const fz = smoothstep(z - iz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return lerp(lerp(a, b, fx), lerp(c, d, fx), fz);
}

function fbm2D(x: number, z: number, octaves = 5): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    val += amp * valueNoise2D(x * freq, z * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return val / norm;
}

function ridgedFbm2D(x: number, z: number, octaves = 4): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(valueNoise2D(x * freq, z * freq) * 2 - 1);
    val += amp * n * n;
    norm += amp;
    amp *= 0.5;
    freq *= 2.12;
  }
  return val / norm;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothRange(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0 || 1e-5));
  return t * t * (3 - 2 * t);
}

export interface BuiltAlpineTerrain {
  group: THREE.Group;
  sampleTerrainHeight: (x: number, z: number) => number;
  dispose: () => void;
}

interface PropPlacement {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  colorTint: number;
}

/**
 * Generates a lightweight terrain micro-detail roughness/bump canvas texture
 * so grass meadows and granite cliffs never look smooth or plastic.
 */
function createTerrainDetailTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = fbm2D(x * 0.08, y * 0.08, 3);
      const grain = hash2(x * 3, y * 3) * 0.14;
      const v = Math.floor(clamp01(0.76 + (n - 0.5) * 0.34 + (grain - 0.07)) * 255);
      const idx = (y * size + x) * 4;
      img.data[idx] = v;
      img.data[idx + 1] = v;
      img.data[idx + 2] = v;
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(64, 64);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds Layer 2 (Midground Terrain + Road Flattening + Height/Slope Shading + GLB/Fallback Instancing)
 * and the dramatic 360° Background Snow-Capped Alpine Peaks ring for Lauterbrunnen-style depth.
 */
export function buildAlpineTerrain(road: BuiltAlpineRoad): BuiltAlpineTerrain {
  const group = new THREE.Group();
  group.name = 'AlpinePass_Layer2_Terrain';

  const disposables: Array<{ dispose: () => void }> = [];
  let disposed = false;

  const roadSamples = road.samples;
  const roadHalfW = ALPINE_ROAD_CONFIG.roadWidth * 0.5;

  // Natural slope heightfield before road carving (north slope rises into snowy summit massif, south drops into green valley)
  const rawAlpineHeight = (x: number, z: number): number => {
    // Overall valley-to-mountain ramp: rises sharply behind the hairpins (-Z) and opens to a deep green valley (+Z)
    const northRamp = smoothRange(320, -520, z) * 116;
    const westFlank = smoothRange(-180, -760, x) * 62;
    const eastFlank = smoothRange(140, 740, x) * 74;

    const macro = (fbm2D(x * 0.0018 + 4.1, z * 0.0018 - 2.3, 4) - 0.45) * 48;
    const ridge = ridgedFbm2D(x * 0.0029 - 1.7, z * 0.0029 + 3.8, 3) * 38;
    const micro = (fbm2D(x * 0.011, z * 0.011, 2) - 0.5) * 6.5;

    // Gentle valley depression south-east (gives Lauterbrunnen chalet meadow!)
    const meadowDist = Math.hypot(x - 160, z - 380);
    const valleyCarve = (1 - smoothRange(100, 420, meadowDist)) * 22;

    return 8 + northRamp + westFlank + eastFlank + macro + ridge * 0.75 + micro - valleyCarve;
  };

  // Compute road distance & blended elevation across the terrain grid cleanly
  const sampleRoadBlend = (x: number, z: number): { height: number; dist: number; roadY: number } => {
    let minD2 = Infinity;
    let nearestY = 18;
    // Stride 2 for fast terrain generation while preserving smooth switchback curves
    for (let i = 0; i < roadSamples.length; i += 2) {
      const s = roadSamples[i];
      const dx = x - s.x;
      const dz = z - s.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < minD2) {
        minD2 = d2;
        nearestY = s.y;
      }
    }

    const dist = Math.sqrt(minD2);
    const rawH = rawAlpineHeight(x, z);

    // Strictly keep terrain well below the road deck inside the road corridor so asphalt NEVER clips
    const roadBedY = nearestY - 1.15;
    const innerEdge = roadHalfW + 2.6;
    const outerBlend = innerEdge + 38;

    if (dist <= innerEdge) {
      return { height: roadBedY, dist, roadY: nearestY };
    }
    if (dist >= outerBlend) {
      // Never allow stray peaks to poke inside immediate switchback corridor
      return { height: rawH, dist, roadY: nearestY };
    }

    const blend = smoothRange(innerEdge, outerBlend, dist);
    // Keep embankment slightly tucked below the retaining wall top near the edge
    const clampedTarget = Math.min(rawH, nearestY + (dist - innerEdge) * 0.42);
    return {
      height: lerp(roadBedY, blend > 0.75 ? lerp(clampedTarget, rawH, (blend - 0.75) / 0.25) : clampedTarget, blend),
      dist,
      roadY: nearestY,
    };
  };

  // --- 1. Midground Terrain Mesh (2000m x 2000m, 168x168 segments) ---
  const terrainSize = 2000;
  const segments = 168;
  const terrainGeo = new THREE.PlaneGeometry(terrainSize, terrainSize, segments, segments);
  terrainGeo.rotateX(-Math.PI / 2);

  const posAttr = terrainGeo.attributes.position as THREE.BufferAttribute;
  const vertexCount = posAttr.count;
  const roadDistCache = new Float32Array(vertexCount);

  for (let i = 0; i < vertexCount; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const { height, dist } = sampleRoadBlend(x, z);
    posAttr.setY(i, height);
    roadDistCache[i] = dist;
  }

  terrainGeo.computeVertexNormals();
  const normAttr = terrainGeo.attributes.normal as THREE.BufferAttribute;

  // Apply Height & Slope-based Vertex Colors (Swiss Alps palette from PDF)
  const colors = new Float32Array(vertexCount * 3);
  const cGrass = new THREE.Color(ALPINE_PALETTE.valleyGrass);
  const cMeadow = new THREE.Color(ALPINE_PALETTE.meadowWarm);
  const cRock = new THREE.Color(ALPINE_PALETTE.graniteCliff);
  const cRockDark = new THREE.Color(ALPINE_PALETTE.graniteDark);
  const cSnow = new THREE.Color(ALPINE_PALETTE.alpineSnow);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < vertexCount; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const ny = normAttr.getY(i);
    const slopeSteepness = 1 - ny; // 0 = flat, 1 = vertical cliff
    const nPatch = fbm2D(x * 0.012 + 9.2, z * 0.012 - 5.1, 2);

    // Base valley grass / sunlit meadow blend
    tmpColor.copy(cGrass).lerp(cMeadow, clamp01(nPatch * 1.15 - 0.12));

    // Blend in dark granite rock on steeper escarpments & road cuts
    const rockBySlope = smoothRange(0.18, 0.42, slopeSteepness);
    const rockByHeight = smoothRange(95, 165, y) * 0.55;
    const rockMask = clamp01(Math.max(rockBySlope, rockByHeight));
    const rockColor = tmpColor.clone().copy(cRock).lerp(cRockDark, clamp01((1 - nPatch) * 0.9));
    tmpColor.lerp(rockColor, rockMask);

    // Subtle gravel shoulder tint immediately beside the asphalt
    const roadDist = roadDistCache[i];
    if (roadDist < roadHalfW + 8) {
      const shoulderMask = 1 - smoothRange(roadHalfW + 1, roadHalfW + 8, roadDist);
      tmpColor.lerp(cRock, shoulderMask * 0.58);
    }

    // Alpine snow patches above ~118m (leaves rock exposed on sheer cliffs!)
    const snowNoise = (nPatch - 0.5) * 18;
    const snowByHeight = smoothRange(112 + snowNoise, 148 + snowNoise, y);
    const snowSlopeAllow = 1 - smoothRange(0.32, 0.62, slopeSteepness);
    const snowMask = clamp01(snowByHeight * snowSlopeAllow);
    tmpColor.lerp(cSnow, snowMask);

    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }

  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const detailTex = createTerrainDetailTexture();
  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: detailTex,
    roughness: 0.93,
    metalness: 0.02,
    envMapIntensity: 0.72,
  });

  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  terrainMesh.castShadow = false;
  terrainMesh.name = 'AlpineMidgroundTerrain';
  group.add(terrainMesh);
  disposables.push(terrainGeo, detailTex, terrainMat);

  // --- 2. Towering 360° Background Snow-Capped Alpine Peaks Ring (Zero Shadow Cost) ---
  const ringRadialSegs = 128;
  const ringDepthSegs = 20;
  const innerRadius = 920;
  const outerRadius = 2180;
  const ringPos: number[] = [];
  const ringColors: number[] = [];
  const ringIdx: number[] = [];

  for (let r = 0; r <= ringDepthSegs; r++) {
    const rt = r / ringDepthSegs;
    const radius = lerp(innerRadius, outerRadius, rt);
    // Rise sharply to massive jagged alpine crests around mid-ring, then slope down outside
    const profile = Math.sin(Math.pow(rt, 0.72) * Math.PI);

    for (let a = 0; a <= ringRadialSegs; a++) {
      const angle = (a / ringRadialSegs) * Math.PI * 2;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;

      const peakNoise = ridgedFbm2D(x * 0.0014 + 2.7, z * 0.0014 - 4.3, 4);
      const secondary = fbm2D(x * 0.003 + 7.1, z * 0.003 + 1.4, 3);
      // Extra towering Matterhorn/Eiger massif directly north behind the hairpin pass!
      const northMassifBoost = smoothRange(-0.1, -0.92, Math.sin(angle)) * 185;
      const y =
        -12 +
        profile * (220 + peakNoise * 310 + secondary * 80 + northMassifBoost);

      ringPos.push(x, y, z);

      // Peak vertex colors: green base -> dark granite escarpment -> crisp sunlit glacier snow
      const snowLine = 195 + (secondary - 0.5) * 68;
      const peakGrass = cGrass.clone().lerp(cRockDark, smoothRange(20, 120, y));
      const rockToSnow = smoothRange(snowLine - 36, snowLine + 44, y);
      // Expose dark rock striations along lower ridge bands
      const cliffStreak = peakNoise > 0.68 ? 0.25 : 0;
      peakGrass.lerp(cRock, clamp01(smoothRange(80, 180, y) * 0.85));
      peakGrass.lerp(cSnow, clamp01(rockToSnow - cliffStreak * (1 - smoothRange(snowLine + 50, snowLine + 160, y))));
      ringColors.push(peakGrass.r, peakGrass.g, peakGrass.b);
    }
  }

  for (let r = 0; r < ringDepthSegs; r++) {
    for (let a = 0; a < ringRadialSegs; a++) {
      const i0 = r * (ringRadialSegs + 1) + a;
      const i1 = i0 + 1;
      const i2 = i0 + (ringRadialSegs + 1);
      const i3 = i2 + 1;
      // Right-handed Y-up winding so normals face UP & INWARD toward the sunlit valley
      ringIdx.push(i0, i1, i2, i1, i3, i2);
    }
  }

  const ringGeo = new THREE.BufferGeometry();
  ringGeo.setAttribute('position', new THREE.Float32BufferAttribute(ringPos, 3));
  ringGeo.setAttribute('color', new THREE.Float32BufferAttribute(ringColors, 3));
  ringGeo.setIndex(ringIdx);
  ringGeo.computeVertexNormals();

  const ringMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.0,
    envMapIntensity: 0.72,
    side: THREE.DoubleSide,
  });

  const ringMesh = new THREE.Mesh(ringGeo, ringMat);
  ringMesh.castShadow = false;
  ringMesh.receiveShadow = false;
  ringMesh.name = 'AlpineBackgroundPeaks';
  group.add(ringMesh);
  disposables.push(ringGeo, ringMat);

  // --- 3. Distant Lauterbrunnen-Style Valley Waterfall Accent ---
  const fallGeo = new THREE.PlaneGeometry(12, 118);
  const fallMat = new THREE.MeshBasicMaterial({
    color: 0xdff0fc,
    transparent: true,
    opacity: 0.52,
    side: THREE.DoubleSide,
  });
  const waterfall = new THREE.Mesh(fallGeo, fallMat);
  waterfall.position.set(420, 74, -990);
  waterfall.rotation.y = -0.35;
  waterfall.name = 'AlpineDistantWaterfall';
  group.add(waterfall);
  disposables.push(fallGeo, fallMat);

  // --- 4. Deterministic Prop Placements (Trees, Rocks, Swiss Chalets) ---
  const sampleHeightFast = (x: number, z: number): number => sampleRoadBlend(x, z).height;

  let seed = 88421;
  const rand = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const pinePlacements: PropPlacement[] = [];
  const rockPlacements: PropPlacement[] = [];
  const chaletPlacements: PropPlacement[] = [];

  // Scatter ~780 Alpine Pine Trees across green mid/low slopes outside the road corridor
  for (let i = 0; i < 3200 && pinePlacements.length < 780; i++) {
    const x = (rand() - 0.5) * 1650;
    const z = (rand() - 0.5) * 1650;
    const { height, dist } = sampleRoadBlend(x, z);
    if (dist < roadHalfW + 9.5) continue;
    if (height < 6 || height > 122) continue;

    // Natural clustered forest density using noise
    const grove = fbm2D(x * 0.0085, z * 0.0085, 2);
    if (grove < 0.36 && rand() > 0.25) continue;

    pinePlacements.push({
      x,
      y: height - 0.25,
      z,
      yaw: rand() * Math.PI * 2,
      scale: 0.8 + rand() * 0.72,
      colorTint: 0.85 + rand() * 0.32,
    });
  }

  // Scatter ~280 Granite Boulders along cliff shoulders & alpine outcrops
  for (let i = 0; i < 1600 && rockPlacements.length < 280; i++) {
    const x = (rand() - 0.5) * 1450;
    const z = (rand() - 0.5) * 1450;
    const { height, dist } = sampleRoadBlend(x, z);
    if (dist < roadHalfW + 4.8) continue;

    // Higher chance near road bends / upper rocky slopes
    const nearRoad = dist < roadHalfW + 26;
    if (!nearRoad && height < 58 && rand() > 0.35) continue;

    rockPlacements.push({
      x,
      y: height - 0.45,
      z,
      yaw: rand() * Math.PI * 2,
      scale: nearRoad ? 0.65 + rand() * 1.15 : 1.1 + rand() * 2.4,
      colorTint: 0.78 + rand() * 0.35,
    });
  }

  // Place ~12 cozy Swiss Timber Chalets in the sunlit green valley meadow
  for (let i = 0; i < 400 && chaletPlacements.length < 12; i++) {
    const x = -280 + rand() * 680;
    const z = 290 + rand() * 240;
    const { height, dist } = sampleRoadBlend(x, z);
    if (dist < 26 || height > 44) continue;
    if (chaletPlacements.some((c) => Math.hypot(c.x - x, c.z - z) < 34)) continue;

    chaletPlacements.push({
      x,
      y: height - 0.35,
      z,
      yaw: rand() * Math.PI * 2,
      scale: 0.9 + rand() * 0.32,
      colorTint: 0.92 + rand() * 0.14,
    });
  }

  // Mount clean Low-Poly Fallback InstancedMeshes immediately, then swap if optional GLBs exist
  const pineFallbackGroup = createFallbackPineInstances(pinePlacements, disposables);
  const rockFallbackGroup = createFallbackRockInstances(rockPlacements, disposables);
  const chaletFallbackGroup = createFallbackChaletInstances(chaletPlacements, disposables);

  group.add(pineFallbackGroup);
  group.add(rockFallbackGroup);
  group.add(chaletFallbackGroup);

  const tryUpgradeWithGlb = async (
    glbPath: string,
    placements: readonly PropPlacement[],
    fallbackObj: THREE.Object3D,
    label: string,
  ): Promise<void> => {
    try {
      const response = await fetch(glbPath);
      const contentType = response.headers.get('content-type') ?? '';
      if (!response.ok || contentType.includes('text/html')) {
        console.info(
          `[AlpinePass] Optional model not found (${glbPath}) — using low-poly fallback ${label} (${placements.length} instances).`,
        );
        return;
      }

      const buf = await response.arrayBuffer();
      if (disposed || buf.byteLength < 12) return;

      const loader = new GLTFLoader();
      const draco = new DRACOLoader();
      draco.setDecoderPath('/draco/');
      loader.setDRACOLoader(draco);
      let gltf;
      try {
        gltf = await loader.parseAsync(buf, '');
      } finally {
        draco.dispose();
      }

      if (disposed) return;

      // Normalize height/origin and instance every mesh child inside the GLB
      const bbox = new THREE.Box3().setFromObject(gltf.scene);
      const size = bbox.getSize(new THREE.Vector3());
      const normScale = size.y > 0.01 ? 1 / size.y : 1;
      const targetHeight = label === 'pine trees' ? 10.5 : label === 'alpine rocks' ? 2.4 : 6.2;
      const baseScale = normScale * targetHeight;

      const glbContainer = new THREE.Group();
      glbContainer.name = `AlpineGLB_${label}`;
      const dummy = new THREE.Object3D();

      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        const geo = child.geometry.clone();
        geo.applyMatrix4(child.matrixWorld);
        const mat = Array.isArray(child.material) ? child.material[0] : child.material;
        const inst = new THREE.InstancedMesh(geo, mat, placements.length);
        inst.castShadow = false;
        inst.receiveShadow = true;

        for (let i = 0; i < placements.length; i++) {
          const p = placements[i];
          dummy.position.set(p.x, p.y - bbox.min.y * baseScale * p.scale, p.z);
          dummy.rotation.set(0, p.yaw, 0);
          dummy.scale.setScalar(baseScale * p.scale);
          dummy.updateMatrix();
          inst.setMatrixAt(i, dummy.matrix);
        }
        inst.instanceMatrix.needsUpdate = true;
        glbContainer.add(inst);
        disposables.push(geo, mat);
      });

      group.remove(fallbackObj);
      group.add(glbContainer);
    } catch {
      console.info(
        `[AlpinePass] Using low-poly fallback for ${label} (${glbPath} unavailable).`,
      );
    }
  };

  void tryUpgradeWithGlb(ALPINE_ASSETS.pineTreeGlb, pinePlacements, pineFallbackGroup, 'pine trees');
  void tryUpgradeWithGlb(ALPINE_ASSETS.alpineRockGlb, rockPlacements, rockFallbackGroup, 'alpine rocks');
  void tryUpgradeWithGlb(ALPINE_ASSETS.swissChaletGlb, chaletPlacements, chaletFallbackGroup, 'swiss chalets');

  const dispose = (): void => {
    disposed = true;
    for (const d of disposables) {
      d.dispose();
    }
  };

  return {
    group,
    sampleTerrainHeight: sampleHeightFast,
    dispose,
  };
}

function createFallbackPineInstances(
  placements: readonly PropPlacement[],
  disposables: Array<{ dispose: () => void }>,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = 'AlpineFallbackPines';

  const trunkGeo = new THREE.CylinderGeometry(0.22, 0.36, 3.2, 6);
  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0x4b3828,
    roughness: 0.92,
  });

  // 3 stacked low-poly spruce tiers for lush Swiss conifer silhouettes (still only 4 draw calls!)
  const lowerGeo = new THREE.ConeGeometry(2.5, 4.6, 7);
  const midGeo = new THREE.ConeGeometry(1.95, 4.4, 7);
  const upperGeo = new THREE.ConeGeometry(1.3, 4.2, 7);
  const foliageMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.02,
  });

  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, placements.length);
  const lowerInst = new THREE.InstancedMesh(lowerGeo, foliageMat, placements.length);
  const midInst = new THREE.InstancedMesh(midGeo, foliageMat, placements.length);
  const upperInst = new THREE.InstancedMesh(upperGeo, foliageMat, placements.length);

  trunkInst.castShadow = false;
  lowerInst.castShadow = false;
  midInst.castShadow = false;
  upperInst.castShadow = false;
  lowerInst.receiveShadow = true;
  midInst.receiveShadow = true;
  upperInst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const baseDark = new THREE.Color(ALPINE_PALETTE.pineDark);
  const baseMid = new THREE.Color(ALPINE_PALETTE.pineMid);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    dummy.position.set(p.x, p.y + 1.5 * p.scale, p.z);
    dummy.rotation.set(0, p.yaw, 0);
    dummy.scale.setScalar(p.scale);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(p.x, p.y + 4.1 * p.scale, p.z);
    dummy.updateMatrix();
    lowerInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(p.x, p.y + 6.4 * p.scale, p.z);
    dummy.rotation.set(0, p.yaw + 0.38, 0);
    dummy.updateMatrix();
    midInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(p.x, p.y + 8.6 * p.scale, p.z);
    dummy.rotation.set(0, p.yaw + 0.76, 0);
    dummy.updateMatrix();
    upperInst.setMatrixAt(i, dummy.matrix);

    tmpColor.copy(baseDark).lerp(baseMid, clamp01(p.colorTint - 0.85) * 2.5);
    lowerInst.setColorAt(i, tmpColor);
    tmpColor.multiplyScalar(1.07);
    midInst.setColorAt(i, tmpColor);
    tmpColor.multiplyScalar(1.08);
    upperInst.setColorAt(i, tmpColor);
  }

  trunkInst.instanceMatrix.needsUpdate = true;
  lowerInst.instanceMatrix.needsUpdate = true;
  midInst.instanceMatrix.needsUpdate = true;
  upperInst.instanceMatrix.needsUpdate = true;
  if (lowerInst.instanceColor) lowerInst.instanceColor.needsUpdate = true;
  if (midInst.instanceColor) midInst.instanceColor.needsUpdate = true;
  if (upperInst.instanceColor) upperInst.instanceColor.needsUpdate = true;

  grp.add(trunkInst, lowerInst, midInst, upperInst);
  disposables.push(trunkGeo, trunkMat, lowerGeo, midGeo, upperGeo, foliageMat);
  return grp;
}

function createFallbackRockInstances(
  placements: readonly PropPlacement[],
  disposables: Array<{ dispose: () => void }>,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = 'AlpineFallbackRocks';

  const rockGeo = new THREE.DodecahedronGeometry(1.3, 0);
  const rockMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.94,
    metalness: 0.04,
  });

  const inst = new THREE.InstancedMesh(rockGeo, rockMat, placements.length);
  inst.castShadow = false;
  inst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const baseRock = new THREE.Color(ALPINE_PALETTE.graniteCliff);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    dummy.position.set(p.x, p.y + 0.55 * p.scale, p.z);
    dummy.rotation.set(p.yaw * 0.4, p.yaw, p.yaw * 0.2);
    dummy.scale.set(p.scale * 1.15, p.scale * 0.72, p.scale * 0.96);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);

    tmpColor.copy(baseRock).multiplyScalar(p.colorTint);
    inst.setColorAt(i, tmpColor);
  }

  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;

  grp.add(inst);
  disposables.push(rockGeo, rockMat);
  return grp;
}

function createFallbackChaletInstances(
  placements: readonly PropPlacement[],
  disposables: Array<{ dispose: () => void }>,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = 'AlpineFallbackChalets';

  const baseGeo = new THREE.BoxGeometry(8.5, 4.6, 11.2);
  const baseMat = new THREE.MeshStandardMaterial({
    color: ALPINE_PALETTE.chaletWood,
    roughness: 0.88,
  });
  const roofGeo = new THREE.ConeGeometry(8.4, 3.6, 4);
  roofGeo.rotateY(Math.PI / 4);
  roofGeo.scale(0.88, 1, 1.15);
  const roofMat = new THREE.MeshStandardMaterial({
    color: ALPINE_PALETTE.chaletRoof,
    roughness: 0.9,
  });

  const baseInst = new THREE.InstancedMesh(baseGeo, baseMat, placements.length);
  const roofInst = new THREE.InstancedMesh(roofGeo, roofMat, placements.length);
  baseInst.receiveShadow = true;
  roofInst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    dummy.position.set(p.x, p.y + 2.3 * p.scale, p.z);
    dummy.rotation.set(0, p.yaw, 0);
    dummy.scale.setScalar(p.scale);
    dummy.updateMatrix();
    baseInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(p.x, p.y + 6.2 * p.scale, p.z);
    dummy.updateMatrix();
    roofInst.setMatrixAt(i, dummy.matrix);
  }

  baseInst.instanceMatrix.needsUpdate = true;
  roofInst.instanceMatrix.needsUpdate = true;
  grp.add(baseInst, roofInst);
  disposables.push(baseGeo, baseMat, roofGeo, roofMat);
  return grp;
}
