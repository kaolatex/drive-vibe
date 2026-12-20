import * as THREE from 'three';
import { Water } from 'three/examples/jsm/objects/Water.js';
import type { AlpineMaterialBundle } from './AlpineMaterials';
import type { BuiltValleyLayout } from './AlpineValleyLayout';
import { fbm2D, lerp, mulberry32 } from './noise';
import { ALPINE_VALLEY_CONFIG } from './types';

export interface BuiltAlpineProps {
  readonly group: THREE.Group;
  readonly water: Water;
  readonly stats: {
    pines: number;
    grassTufts: number;
    wildflowers: number;
    chalets: number;
    boulders: number;
  };
  updateWater: (dt: number, sunDir: THREE.Vector3) => void;
  dispose: () => void;
}

/**
 * Builds detailed multi-material Bernese Oberland Swiss Chalet part geometries
 * (1: stone plinth, 2: timber walls + gable + balcony, 3: overhanging pitched roof, 4: windows & flowerboxes).
 */
function createSwissChaletGeometries(): {
  stoneGeo: THREE.BufferGeometry;
  timberGeo: THREE.BufferGeometry;
  roofGeo: THREE.BufferGeometry;
  windowGeo: THREE.BufferGeometry;
} {
  // Helper to append an axis-aligned or pitched box/prism into arrays
  const mergeBoxes = (
    boxes: Array<{ cx: number; cy: number; cz: number; sx: number; sy: number; sz: number }>,
  ): THREE.BufferGeometry => {
    const pos: number[] = [];
    const norm: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];

    for (const b of boxes) {
      const g = new THREE.BoxGeometry(b.sx, b.sy, b.sz);
      g.translate(b.cx, b.cy, b.cz);
      const gp = g.attributes.position as THREE.BufferAttribute;
      const gn = g.attributes.normal as THREE.BufferAttribute;
      const gu = g.attributes.uv as THREE.BufferAttribute;
      const gi = g.index!;
      const base = pos.length / 3;

      for (let i = 0; i < gp.count; i++) {
        pos.push(gp.getX(i), gp.getY(i), gp.getZ(i));
        norm.push(gn.getX(i), gn.getY(i), gn.getZ(i));
        uvs.push(gu.getX(i), gu.getY(i));
      }
      for (let i = 0; i < gi.count; i++) {
        idx.push(base + gi.getX(i));
      }
      g.dispose();
    }

    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    out.setIndex(idx);
    return out;
  };

  // 1. Stone Masonry Plinth (extends -2.6m down into hillside up to +1.15m ground floor base)
  const stoneGeo = mergeBoxes([
    { cx: 0, cy: -0.72, cz: 0, sx: 8.6, sy: 3.75, sz: 10.8 },
    // Front stone steps
    { cx: 0, cy: 0.45, cz: 5.75, sx: 2.4, sy: 1.1, sz: 0.9 },
  ]);

  // 2. Dark Stained Timber Body + Attic Gable + Front/Side Wooden Balcony & Railings
  const timberBoxes = [
    // Main 2-story timber cabin body
    { cx: 0, cy: 3.15, cz: 0, sx: 8.4, sy: 4.0, sz: 10.4 },
    // Stepped gable attic core
    { cx: 0, cy: 5.75, cz: 0, sx: 5.6, sy: 1.35, sz: 10.2 },
    { cx: 0, cy: 6.75, cz: 0, sx: 2.6, sy: 0.95, sz: 10.0 },
    // Classic Swiss upper-floor front balcony deck (+Z)
    { cx: 0, cy: 3.25, cz: 5.75, sx: 8.6, sy: 0.22, sz: 1.35 },
    // Balcony front solid timber parapet / flower rail
    { cx: 0, cy: 3.82, cz: 6.34, sx: 8.6, sy: 0.88, sz: 0.16 },
    // Balcony side rails
    { cx: -4.22, cy: 3.82, cz: 5.75, sx: 0.16, sy: 0.88, sz: 1.25 },
    { cx: 4.22, cy: 3.82, cz: 5.75, sx: 0.16, sy: 0.88, sz: 1.25 },
    // Support timber brackets under balcony & roof ridge beam
    { cx: -3.2, cy: 2.75, cz: 5.55, sx: 0.24, sy: 0.85, sz: 0.9 },
    { cx: 3.2, cy: 2.75, cz: 5.55, sx: 0.24, sy: 0.85, sz: 0.9 },
    { cx: 0, cy: 7.35, cz: 0, sx: 0.35, sy: 0.38, sz: 12.6 },
  ];
  const timberGeo = mergeBoxes(timberBoxes);

  // 3. Wide Overhanging Pitched Gable Roof (~28 deg Swiss Alpine pitch, 1.2m eaves overhang)
  const roofSlopeL = new THREE.BoxGeometry(6.1, 0.28, 12.8);
  roofSlopeL.rotateZ(0.47);
  roofSlopeL.translate(-2.52, 6.22, 0);

  const roofSlopeR = new THREE.BoxGeometry(6.1, 0.28, 12.8);
  roofSlopeR.rotateZ(-0.47);
  roofSlopeR.translate(2.52, 6.22, 0);

  const chimney = new THREE.BoxGeometry(0.85, 1.8, 0.85);
  chimney.translate(1.8, 7.1, -2.2);

  const roofPos: number[] = [];
  const roofNorm: number[] = [];
  const roofUv: number[] = [];
  const roofIdx: number[] = [];
  for (const part of [roofSlopeL, roofSlopeR, chimney]) {
    const gp = part.attributes.position as THREE.BufferAttribute;
    const gn = part.attributes.normal as THREE.BufferAttribute;
    const gu = part.attributes.uv as THREE.BufferAttribute;
    const gi = part.index!;
    const base = roofPos.length / 3;
    for (let i = 0; i < gp.count; i++) {
      roofPos.push(gp.getX(i), gp.getY(i), gp.getZ(i));
      roofNorm.push(gn.getX(i), gn.getY(i), gn.getZ(i));
      roofUv.push(gu.getX(i), gu.getY(i));
    }
    for (let i = 0; i < gi.count; i++) roofIdx.push(base + gi.getX(i));
    part.dispose();
  }
  const roofGeo = new THREE.BufferGeometry();
  roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(roofPos, 3));
  roofGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roofNorm, 3));
  roofGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roofUv, 2));
  roofGeo.setIndex(roofIdx);

  // 4. Shuttered Windows with Red Geranium Flowerboxes (front, back & sides)
  const windowGeo = mergeBoxes([
    // Front lower & upper balcony windows (+Z)
    { cx: -2.2, cy: 2.15, cz: 5.22, sx: 1.45, sy: 1.25, sz: 0.12 },
    { cx: 2.2, cy: 2.15, cz: 5.22, sx: 1.45, sy: 1.25, sz: 0.12 },
    { cx: -2.1, cy: 4.35, cz: 5.22, sx: 1.45, sy: 1.25, sz: 0.12 },
    { cx: 2.1, cy: 4.35, cz: 5.22, sx: 1.45, sy: 1.25, sz: 0.12 },
    { cx: 0, cy: 5.85, cz: 5.12, sx: 1.2, sy: 1.05, sz: 0.12 },
    // Rear gable windows (-Z)
    { cx: -2.1, cy: 4.25, cz: -5.22, sx: 1.45, sy: 1.25, sz: 0.12 },
    { cx: 2.1, cy: 4.25, cz: -5.22, sx: 1.45, sy: 1.25, sz: 0.12 },
    // Side windows (-X / +X)
    { cx: -4.22, cy: 4.2, cz: -1.8, sx: 0.12, sy: 1.2, sz: 1.4 },
    { cx: -4.22, cy: 4.2, cz: 1.8, sx: 0.12, sy: 1.2, sz: 1.4 },
    { cx: 4.22, cy: 4.2, cz: -1.8, sx: 0.12, sy: 1.2, sz: 1.4 },
    { cx: 4.22, cy: 4.2, cz: 1.8, sx: 0.12, sy: 1.2, sz: 1.4 },
  ]);

  return { stoneGeo, timberGeo, roofGeo, windowGeo };
}

function createPastureFenceSegmentGeometry(): THREE.BufferGeometry {
  const post = new THREE.BoxGeometry(0.14, 1.25, 0.14);
  post.translate(-1.75, 0.55, 0);
  const rail1 = new THREE.BoxGeometry(3.55, 0.1, 0.07);
  rail1.translate(0, 0.92, 0);
  const rail2 = new THREE.BoxGeometry(3.55, 0.1, 0.07);
  rail2.translate(0, 0.52, 0);

  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (const g of [post, rail1, rail2]) {
    const gp = g.attributes.position as THREE.BufferAttribute;
    const gn = g.attributes.normal as THREE.BufferAttribute;
    const gu = g.attributes.uv as THREE.BufferAttribute;
    const gi = g.index!;
    const base = pos.length / 3;
    for (let i = 0; i < gp.count; i++) {
      pos.push(gp.getX(i), gp.getY(i), gp.getZ(i));
      norm.push(gn.getX(i), gn.getY(i), gn.getZ(i));
      uvs.push(gu.getX(i), gu.getY(i));
    }
    for (let i = 0; i < gi.count; i++) idx.push(base + gi.getX(i));
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  out.setIndex(idx);
  return out;
}

export function buildAlpineWorldProps(
  layout: BuiltValleyLayout,
  mats: AlpineMaterialBundle,
): BuiltAlpineProps {
  const group = new THREE.Group();
  group.name = 'SwissAlpineWorldProps';

  const disposables: Array<{ dispose: () => void }> = [];
  const waterLevel = ALPINE_VALLEY_CONFIG.waterLevel;
  const halfRoad = ALPINE_VALLEY_CONFIG.roadWidth * 0.5;
  const samples = layout.samples;
  const n = samples.length;

  // --- 1. Signature Swiss Turquoise Lake & Glacial River (`THREE.Water` Real-Time Planar Reflection) ---
  const waterGeo = new THREE.PlaneGeometry(980, 820);
  const water = new Water(waterGeo, {
    textureWidth: 512,
    textureHeight: 512,
    waterNormals: mats.waterNormalsTex,
    sunDirection: new THREE.Vector3(0.45, 0.72, 0.42).normalize(),
    sunColor: 0xfff8ea,
    waterColor: 0x078da5, // Rich Oeschinensee / Lake Brienz Glacial Turquoise (#078DA5)
    distortionScale: 1.25,
    fog: true,
    clipBias: 0.003,
  });
  water.rotation.x = -Math.PI / 2;
  water.position.set(-130, waterLevel, -25);
  water.name = 'OeschinenseeTurquoiseWater';

  // Tune Water shader: suppress washed-out white surface diffuse (0.3 -> 0.035) so deep turquoise-emerald
  // glacial mineral scatter glows vibrantly while reflecting snow peaks & blue sky!
  const waterMat = water.material as THREE.ShaderMaterial;
  if (waterMat.uniforms?.size) {
    waterMat.uniforms.size.value = 3.6;
  }
  waterMat.fragmentShader = waterMat.fragmentShader
    .replace('float rf0 = 0.02;', 'float rf0 = 0.14;')
    .replace(
      'vec3 scatter = max( 0.0, dot( surfaceNormal, eyeDirection ) ) * waterColor;',
      'vec3 scatter = ( 0.62 + 0.48 * max( 0.0, dot( surfaceNormal, eyeDirection ) ) ) * waterColor;',
    )
    .replace(
      'sunColor * diffuseLight * 0.3 + scatter',
      'sunColor * diffuseLight * 0.035 + scatter',
    );
  waterMat.needsUpdate = true;

  group.add(water);
  disposables.push(waterGeo, waterMat);

  // --- 2. Roadside Steel Guardrails, Posts, Reflective Delineators & Chevron Signs ---
  const railGeo = new THREE.BoxGeometry(0.16, 0.28, 1.0);
  const postGeo = new THREE.BoxGeometry(0.12, 0.94, 0.12);
  const delinGeo = new THREE.BoxGeometry(0.1, 0.96, 0.1);
  const chevGeo = new THREE.BoxGeometry(0.82, 0.82, 0.06);
  disposables.push(railGeo, postGeo, delinGeo, chevGeo);

  const railMats: THREE.Matrix4[] = [];
  const postMats: THREE.Matrix4[] = [];
  const delinMats: THREE.Matrix4[] = [];
  const chevMats: THREE.Matrix4[] = [];

  const tmpMat = new THREE.Matrix4();
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();
  const upVec = new THREE.Vector3(0, 1, 0);
  const zAxis = new THREE.Vector3(0, 0, 1);
  const dirVec = new THREE.Vector3();
  const railLat = halfRoad + 0.46;

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const next = samples[(i + 1) % n];
    const absCurv = Math.abs(s.curvature);
    const isSharp = absCurv > ALPINE_VALLEY_CONFIG.guardrailCurvatureThreshold;

    // Check downhill drop on left & right shoulders
    const dropL = s.y - layout.sampleTerrainHeight(s.x - s.rx * (halfRoad + 9), s.z - s.rz * (halfRoad + 9));
    const dropR = s.y - layout.sampleTerrainHeight(s.x + s.rx * (halfRoad + 9), s.z + s.rz * (halfRoad + 9));
    const waterNearL = layout.getWaterDepth(s.x - s.rx * 24, s.z - s.rz * 24) > -2.0;
    const waterNearR = layout.getWaterDepth(s.x + s.rx * 24, s.z + s.rz * 24) > -2.0;

    const putL = dropL > 3.6 || waterNearL || (isSharp && s.curvature < 0);
    const putR = dropR > 3.6 || waterNearR || (isSharp && s.curvature > 0);

    for (const side of [-1, 1] as const) {
      if ((side === -1 && !putL) || (side === 1 && !putR)) continue;
      const p1x = s.x + s.rx * railLat * side;
      const p1z = s.z + s.rz * railLat * side;
      const p2x = next.x + next.rx * railLat * side;
      const p2z = next.z + next.rz * railLat * side;
      const segLen = Math.hypot(p2x - p1x, next.y - s.y, p2z - p1z);

      dirVec.set(p2x - p1x, next.y - s.y, p2z - p1z).normalize();
      tmpPos.set((p1x + p2x) * 0.5, (s.y + next.y) * 0.5 + 0.68, (p1z + p2z) * 0.5);
      tmpQuat.setFromUnitVectors(zAxis, dirVec);
      tmpScale.set(1, 1, segLen + 0.14);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      railMats.push(tmpMat.clone());

      if (i % 2 === 0) {
        tmpPos.set(p1x, s.y + 0.36, p1z);
        tmpQuat.setFromAxisAngle(upVec, s.heading);
        tmpScale.set(1, 1, 1);
        tmpMat.compose(tmpPos, tmpQuat, tmpScale);
        postMats.push(tmpMat.clone());
      }
    }

    if (i % 4 === 0) {
      for (const side of [-1, 1] as const) {
        tmpPos.set(
          s.x + s.rx * (halfRoad + 0.95) * side,
          s.y + 0.5,
          s.z + s.rz * (halfRoad + 0.95) * side,
        );
        tmpQuat.setFromAxisAngle(upVec, s.heading);
        tmpScale.set(1, 1, 1);
        tmpMat.compose(tmpPos, tmpQuat, tmpScale);
        delinMats.push(tmpMat.clone());
      }
    }

    if (absCurv > 0.0115 && i % 3 === 0) {
      const outer: 1 | -1 = s.curvature > 0 ? 1 : -1;
      const sx = s.x + s.rx * (halfRoad + 1.48) * outer;
      const sz = s.z + s.rz * (halfRoad + 1.48) * outer;
      const faceYaw = Math.atan2(-s.tx, -s.tz) + outer * 0.28;
      tmpPos.set(sx, s.y + 1.5, sz);
      tmpQuat.setFromAxisAngle(upVec, faceYaw);
      tmpScale.set(1, 1, 1);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      chevMats.push(tmpMat.clone());
    }
  }

  const mountMatrixBatch = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    list: THREE.Matrix4[],
    castShadow = false,
  ): void => {
    if (list.length === 0) return;
    const inst = new THREE.InstancedMesh(geo, mat, list.length);
    for (let i = 0; i < list.length; i++) inst.setMatrixAt(i, list[i]);
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = castShadow;
    inst.receiveShadow = true;
    group.add(inst);
    disposables.push(inst);
  };

  mountMatrixBatch(railGeo, mats.railMat, railMats, true);
  mountMatrixBatch(postGeo, mats.postMat, postMats, false);
  mountMatrixBatch(delinGeo, mats.delineatorMat, delinMats, false);
  mountMatrixBatch(chevGeo, mats.chevronMat, chevMats, true);

  // --- 3. Swiss Chalet Village Cluster (26 Detailed Multi-Part Chalets + Wooden Pasture Fences) ---
  const rand = mulberry32(20261220);
  const chalets: Array<{ x: number; y: number; z: number; yaw: number; scale: number; roofColor: number }> = [];
  const roofPalette = [0x363230, 0x4b382d, 0x6b3e2b, 0x2e2d2f, 0x5c3a28];

  for (let attempt = 0; attempt < 1800 && chalets.length < ALPINE_VALLEY_CONFIG.chaletCountTarget; attempt++) {
    // Cluster primarily in the sunny East & South-East hillside village overlooking the lake
    const x = 125 + rand() * 560;
    const z = -345 + rand() * 645;
    if (layout.getWaterDepth(x, z) > -14) continue;

    const roadHit = layout.findClosestRoad(x, z);
    const roadDist = roadHit ? roadHit.distXZ : 999;
    if (roadDist < halfRoad + 13.5 || roadDist > 165) continue;

    const y = layout.sampleTerrainHeight(x, z);
    if (y < waterLevel + 2.8 || y > 86) continue;

    const norm = layout.sampleTerrainNormal(x, z);
    if (norm.ny < 0.87) continue; // Only gentle/moderate grassy knolls (< 29 deg)

    if (chalets.some((c) => Math.hypot(c.x - x, c.z - z) < 27)) continue;

    // Orient chalet balcony toward either the turquoise lake (-92, +84) or nearby road
    const toLakeYaw = Math.atan2(-92 - x, 84 - z) + (rand() - 0.5) * 0.45;
    chalets.push({
      x,
      y,
      z,
      yaw: toLakeYaw,
      scale: 0.88 + rand() * 0.28,
      roofColor: roofPalette[chalets.length % roofPalette.length],
    });
  }

  const chaletGeos = createSwissChaletGeometries();
  disposables.push(chaletGeos.stoneGeo, chaletGeos.timberGeo, chaletGeos.roofGeo, chaletGeos.windowGeo);

  if (chalets.length > 0) {
    const stoneInst = new THREE.InstancedMesh(chaletGeos.stoneGeo, mats.chaletStoneMat, chalets.length);
    const timberInst = new THREE.InstancedMesh(chaletGeos.timberGeo, mats.chaletTimberMat, chalets.length);
    const roofInst = new THREE.InstancedMesh(chaletGeos.roofGeo, mats.chaletRoofMat, chalets.length);
    const winInst = new THREE.InstancedMesh(chaletGeos.windowGeo, mats.chaletWindowMat, chalets.length);

    const dummy = new THREE.Object3D();
    const cTmp = new THREE.Color();
    for (let i = 0; i < chalets.length; i++) {
      const c = chalets[i];
      dummy.position.set(c.x, c.y, c.z);
      dummy.rotation.set(0, c.yaw, 0);
      dummy.scale.setScalar(c.scale);
      dummy.updateMatrix();

      stoneInst.setMatrixAt(i, dummy.matrix);
      timberInst.setMatrixAt(i, dummy.matrix);
      roofInst.setMatrixAt(i, dummy.matrix);
      winInst.setMatrixAt(i, dummy.matrix);

      cTmp.setHex(c.roofColor);
      roofInst.setColorAt(i, cTmp);
    }

    for (const inst of [stoneInst, timberInst, roofInst, winInst]) {
      inst.instanceMatrix.needsUpdate = true;
      inst.castShadow = true;
      inst.receiveShadow = true;
      group.add(inst);
      disposables.push(inst);
    }
    if (roofInst.instanceColor) roofInst.instanceColor.needsUpdate = true;
  }

  // Wooden Alpine Pasture Fences along Village & Meadow roadsides (like Ref Image 1!)
  const fenceGeo = createPastureFenceSegmentGeometry();
  disposables.push(fenceGeo);
  const fenceMats: THREE.Matrix4[] = [];

  for (let i = 0; i < n; i += 2) {
    const s = samples[i];
    if (s.zone !== 'village' && !(s.zone === 'lakeshore' && s.x > -120)) continue;
    for (const side of [-1, 1] as const) {
      // Alternating natural pasture fence runs
      const runNoise = fbm2D(s.x * 0.012 + side * 3.1, s.z * 0.012, 2);
      if (runNoise < 0.47) continue;

      const fx = s.x + s.rx * (halfRoad + 5.8) * side;
      const fz = s.z + s.rz * (halfRoad + 5.8) * side;
      if (layout.getWaterDepth(fx, fz) > -4) continue;
      const fy = layout.sampleTerrainHeight(fx, fz);
      const fn = layout.sampleTerrainNormal(fx, fz);
      if (fn.ny < 0.86) continue;
      if (chalets.some((c) => Math.hypot(c.x - fx, c.z - fz) < 12)) continue;

      tmpPos.set(fx, fy, fz);
      tmpQuat.setFromAxisAngle(upVec, s.heading + Math.PI * 0.5);
      tmpScale.set(1, 1, 1);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      fenceMats.push(tmpMat.clone());
    }
  }
  mountMatrixBatch(fenceGeo, mats.fenceWoodMat, fenceMats, true);

  // --- 4. Dense Realistic Norway Spruce Forest (3,800+ Multi-Tiered Alpha-Cutout Trees!) ---
  // Split into Near-Road shadow-casting hero trees vs Far mountain blanket (skips shadow pass outside 76m frustum!)
  type PineEntry = { x: number; y: number; z: number; yaw: number; scale: number; color: THREE.Color; nearRoad: boolean };
  const pines: PineEntry[] = [];
  const darkSpruce = new THREE.Color(0x3a6432);
  const midSpruce = new THREE.Color(0x56893e);
  const sunnySpruce = new THREE.Color(0x74a84c);

  const pushPine = (x: number, z: number, scaleMin: number, scaleMax: number): boolean => {
    if (layout.getWaterDepth(x, z) > -2.2) return false;
    const roadHit = layout.findClosestRoad(x, z);
    const roadDist = roadHit ? roadHit.distXZ : 999;
    if (roadDist < halfRoad + 5.2) return false;
    if (chalets.some((c) => Math.hypot(c.x - x, c.z - z) < 11.5)) return false;

    const y = layout.sampleTerrainHeight(x, z);
    if (y < waterLevel + 1.1 || y > 232) return false;

    const norm = layout.sampleTerrainNormal(x, z);
    if (norm.ny < 0.77) return false;

    const scale = lerp(scaleMin, scaleMax, Math.pow(rand(), 0.85));
    const tintMix = rand();
    const col =
      tintMix < 0.45
        ? darkSpruce.clone().lerp(midSpruce, tintMix / 0.45)
        : midSpruce.clone().lerp(sunnySpruce, (tintMix - 0.45) / 0.55);

    pines.push({
      x,
      y: y - 0.25,
      z,
      yaw: rand() * Math.PI * 2,
      scale,
      color: col,
      nearRoad: roadDist < 54,
    });
    return true;
  };

  // Signature Oeschinensee Peninsula Twin Pines (Ref Image 2!)
  pushPine(11, 198, 1.35, 1.5);
  pushPine(27, 202, 1.25, 1.45);

  // Pass A: Rich roadside & lakeshore framing groves (~1,350 trees)
  for (let attempt = 0; attempt < 9000 && pines.length < 1350; attempt++) {
    const s = samples[Math.floor(rand() * n)];
    const side = rand() < 0.5 ? -1 : 1;
    const lat = side * (halfRoad + 6.0 + Math.pow(rand(), 0.85) * 92);
    const wx = s.x + s.rx * lat;
    const wz = s.z + s.rz * lat;
    const grove = fbm2D(wx * 0.011 + 4.2, wz * 0.011 - 2.9, 3);
    // Leave open sunny meadow pockets in the chalet village & dramatic lake lookouts
    if (s.zone === 'village' && grove < 0.52) continue;
    if (grove < 0.36 && rand() > 0.22) continue;
    pushPine(wx, wz, 0.72, 2.15);
  }

  // Pass B: Broad dense alpine forest blankets across valley & mountain flanks (~2,500+ more trees -> 3,850 total!)
  for (let attempt = 0; attempt < 24000 && pines.length < ALPINE_VALLEY_CONFIG.pineCountTarget; attempt++) {
    const wx = (rand() - 0.5) * 2350;
    const wz = (rand() - 0.5) * 2350;
    const grove = fbm2D(wx * 0.0068 - 7.1, wz * 0.0068 + 3.4, 3);
    if (grove < 0.41) continue;
    pushPine(wx, wz, 0.75, 2.25);
  }

  const mountPineBatch = (batch: PineEntry[], castShadows: boolean): void => {
    if (batch.length === 0) return;
    const trunkInst = new THREE.InstancedMesh(mats.pineTrunkGeo, mats.pineTrunkMat, batch.length);
    const foliageInst = new THREE.InstancedMesh(mats.pineFoliageGeo, mats.pineFoliageMat, batch.length);
    trunkInst.castShadow = castShadows;
    trunkInst.receiveShadow = true;
    foliageInst.castShadow = castShadows;
    foliageInst.receiveShadow = true;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < batch.length; i++) {
      const p = batch[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);
      foliageInst.setMatrixAt(i, dummy.matrix);
      foliageInst.setColorAt(i, p.color);
    }

    trunkInst.instanceMatrix.needsUpdate = true;
    foliageInst.instanceMatrix.needsUpdate = true;
    if (foliageInst.instanceColor) foliageInst.instanceColor.needsUpdate = true;
    group.add(trunkInst, foliageInst);
    disposables.push(trunkInst, foliageInst);
  };

  mountPineBatch(pines.filter((p) => p.nearRoad), true);
  mountPineBatch(pines.filter((p) => !p.nearRoad), false);

  // --- 5. Shoreline, Glacial Riverbank & Cliffside Granite Boulders (~920 instances) ---
  const boulders: Array<{ x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number; shade: number }> = [];

  // Riverbank boulder lining along the Glacial Valley River (Ref Image 4!)
  for (let i = 0; i < 420; i++) {
    const t = rand();
    const z = lerp(-362, -45, t);
    const meander = Math.sin(t * Math.PI * 2.1) * 32;
    const cx = lerp(-248, -142, t) + meander;
    const side = rand() < 0.5 ? -1 : 1;
    const bankOffset = lerp(11, 23, t) + (rand() - 0.3) * 7.5;
    const x = cx + side * bankOffset;
    const y = layout.sampleTerrainHeight(x, z);
    const sc = 0.55 + Math.pow(rand(), 1.4) * 2.1;
    boulders.push({
      x,
      y: y - sc * 0.22,
      z,
      yaw: rand() * Math.PI * 2,
      sx: sc * (0.9 + rand() * 0.4),
      sy: sc * (0.55 + rand() * 0.35),
      sz: sc * (0.85 + rand() * 0.35),
      shade: 0.72 + rand() * 0.42,
    });
  }

  // Lakeshore & Cliffside roadside boulders
  for (let attempt = 0; attempt < 3500 && boulders.length < 920; attempt++) {
    const useLake = attempt < 1400;
    let wx = 0;
    let wz = 0;
    if (useLake) {
      const ang = rand() * Math.PI * 2;
      const r = 155 + rand() * 165;
      wx = -92 + Math.cos(ang) * r * 1.15;
      wz = 84 + Math.sin(ang) * r * 0.78;
      const wd = layout.getWaterDepth(wx, wz);
      if (wd < -8 || wd > 1.6) continue;
    } else {
      const s = samples[Math.floor(rand() * n)];
      const side = rand() < 0.5 ? -1 : 1;
      const lat = side * (halfRoad + 4.4 + Math.pow(rand(), 1.3) * 58);
      wx = s.x + s.rx * lat;
      wz = s.z + s.rz * lat;
    }

    const roadHit = layout.findClosestRoad(wx, wz);
    if (roadHit && roadHit.distXZ < halfRoad + 3.8) continue;
    const wy = layout.sampleTerrainHeight(wx, wz);
    const sc = 0.6 + Math.pow(rand(), 1.5) * 2.8;
    boulders.push({
      x: wx,
      y: wy - sc * 0.28,
      z: wz,
      yaw: rand() * Math.PI * 2,
      sx: sc * (0.9 + rand() * 0.4),
      sy: sc * (0.6 + rand() * 0.4),
      sz: sc * (0.85 + rand() * 0.4),
      shade: 0.68 + rand() * 0.45,
    });
  }

  if (boulders.length > 0) {
    const rockInst = new THREE.InstancedMesh(mats.rockGeo, mats.rockMat, boulders.length);
    rockInst.castShadow = false;
    rockInst.receiveShadow = true;
    rockInst.layers.set(1); // Excluded from planar Water mirror pass for locked 60 FPS!
    const dummy = new THREE.Object3D();
    const cTmp = new THREE.Color();

    for (let i = 0; i < boulders.length; i++) {
      const b = boulders[i];
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(b.yaw * 0.25, b.yaw, b.yaw * 0.18);
      dummy.scale.set(b.sx, b.sy, b.sz);
      dummy.updateMatrix();
      rockInst.setMatrixAt(i, dummy.matrix);
      cTmp.setScalar(b.shade);
      rockInst.setColorAt(i, cTmp);
    }
    rockInst.instanceMatrix.needsUpdate = true;
    if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
    group.add(rockInst);
    disposables.push(rockInst);
  }

  // --- 6. 3D Wind-Swaying Roadside Grass (14,500 Tufts) & Alpine Wildflowers (3,200 Clusters) ---
  const buildFoliageBand = (
    targetCount: number,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    isFlower: boolean,
  ): number => {
    const dummy = new THREE.Object3D();
    const cTmp = new THREE.Color();
    const matrices: THREE.Matrix4[] = [];
    const tints: THREE.Color[] = [];

    const maxTries = targetCount * 3;
    for (let t = 0; t < maxTries && matrices.length < targetCount; t++) {
      const s = samples[Math.floor(rand() * n)];
      const side = rand() < 0.5 ? -1 : 1;
      // Concentrate richly within 1.2m - 58m of the road & lakeshore meadows
      const lat = side * (halfRoad + 1.15 + Math.pow(rand(), 1.55) * 58);
      const wx = s.x + s.rx * lat + (rand() - 0.5) * 3.5;
      const wz = s.z + s.rz * lat + (rand() - 0.5) * 3.5;

      if (layout.getWaterDepth(wx, wz) > -2.4) continue;
      const nearHit = layout.findClosestRoad(wx, wz);
      if (nearHit && nearHit.distXZ < halfRoad + 1.05) continue;

      const wy = layout.sampleTerrainHeight(wx, wz);
      if (wy < waterLevel + 1.4 || wy > 188) continue;

      const wn = layout.sampleTerrainNormal(wx, wz);
      if (wn.ny < 0.885) continue; // Only on lush grass (< 28 deg), never on granite cliff walls!

      if (isFlower) {
        const patch = fbm2D(wx * 0.035 + 9.4, wz * 0.035 - 4.1, 2);
        if (patch < 0.46) continue;
      }

      const sc = isFlower ? 0.78 + rand() * 0.62 : 0.75 + rand() * 0.85;
      dummy.position.set(wx, wy - 0.03, wz);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.set(sc, sc * (0.82 + rand() * 0.45), sc);
      dummy.updateMatrix();
      matrices.push(dummy.matrix.clone());

      const warm = rand();
      if (isFlower) {
        cTmp.setRGB(0.92 + warm * 0.1, 0.94 + warm * 0.08, 0.9 + warm * 0.1);
      } else {
        cTmp.setRGB(0.76 + warm * 0.28, 0.88 + warm * 0.2, 0.68 + warm * 0.2);
      }
      tints.push(cTmp.clone());
    }

    if (matrices.length > 0) {
      const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
      inst.castShadow = false;
      inst.receiveShadow = true;
      inst.layers.set(1); // Excluded from planar Water mirror pass (cuts 350k reflection tris!)
      for (let i = 0; i < matrices.length; i++) {
        inst.setMatrixAt(i, matrices[i]);
        inst.setColorAt(i, tints[i]);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      group.add(inst);
      disposables.push(inst);
    }

    return matrices.length;
  };

  const grassCount = buildFoliageBand(
    ALPINE_VALLEY_CONFIG.grassTuftCountTarget,
    mats.grassTuftGeo,
    mats.grassTuftMat,
    false,
  );
  const flowerCount = buildFoliageBand(
    ALPINE_VALLEY_CONFIG.wildflowerCountTarget,
    mats.wildflowerGeo,
    mats.wildflowerMat,
    true,
  );

  return {
    group,
    water,
    stats: {
      pines: pines.length,
      grassTufts: grassCount,
      wildflowers: flowerCount,
      chalets: chalets.length,
      boulders: boulders.length,
    },
    updateWater: (dt: number, sunDir: THREE.Vector3) => {
      const u = (water.material as THREE.ShaderMaterial).uniforms;
      if (u.time) {
        u.time.value += dt * 0.48;
      }
      if (u.sunDirection) {
        (u.sunDirection.value as THREE.Vector3).copy(sunDir).normalize();
      }
    },
    dispose: () => {
      const mirrorTex = (water.material as THREE.ShaderMaterial).uniforms?.mirrorSampler?.value as
        | THREE.Texture
        | undefined;
      mirrorTex?.dispose();
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}
