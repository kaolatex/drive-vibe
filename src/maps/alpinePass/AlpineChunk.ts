import * as THREE from 'three';
import type { AlpineSharedAssets } from './AlpineMaterials';
import type { GeneratedChunkRoad } from './BiomeGenerator';
import { clamp01, fbm2D, lerp, mulberry32, ridgedFbm2D, smoothRange } from './noise';
import {
  ALPINE_STREAM_CONFIG,
  type AlpineBiome,
  type RoadSample,
} from './types';

export interface BuiltAlpineChunk {
  readonly chunkIndex: number;
  readonly biome: AlpineBiome;
  readonly group: THREE.Group;
  readonly samples: RoadSample[];
  /** Accumulated world shift applied directly to group position + samples on Floating Origin rebase */
  shiftBy: (dx: number, dy: number, dz: number) => void;
  /** Queries exact elevation & surface normal for a point near this chunk */
  sampleAt: (
    x: number,
    z: number,
    hintY?: number,
  ) => { sample: RoadSample; distXZ: number; signedLateral: number } | null;
  dispose: () => void;
}

/**
 * Shared seamless cross-section terrain elevation function evaluated using global noise
 * coordinates (`wx`, `wz`) and smooth biome weights so adjacent chunk seams line up seamlessly!
 */
function evalCrossSectionHeight(
  roadY: number,
  signedLateral: number,
  absNoiseX: number,
  absNoiseZ: number,
  s: RoadSample,
): number {
  const halfW = ALPINE_STREAM_CONFIG.roadWidth * 0.5;
  const dist = Math.abs(signedLateral);
  const innerFlat = halfW + 1.4;
  const sideSign = signedLateral >= 0 ? 1 : -1;

  // Strictly keep terrain below asphalt inside the road corridor
  if (dist <= innerFlat) {
    return roadY - 1.15;
  }

  const dOut = dist - innerFlat;
  const macro = fbm2D(absNoiseX * 0.0042 + 3.1, absNoiseZ * 0.0042 - 1.9, 4);
  const ridge = ridgedFbm2D(absNoiseX * 0.0068 - 2.3, absNoiseZ * 0.0068 + 4.7, 3);
  const detail = (fbm2D(absNoiseX * 0.025, absNoiseZ * 0.025, 2) - 0.5) * 4.2;

  // Smooth bounded biome profiles (never explode to 500m walls — keeps real Alps HDRI horizon visible!)
  const riseNorm = smoothRange(0, 128, dOut);

  // - Valley: gentle rolling green meadows flanking softly upward at outer edges
  const valleyH = -0.8 + riseNorm * 22 + (macro - 0.48) * 14 + detail;

  // - Gorge: sculpted granite hillside rising on `s.cliffSide`, canyon drop-off on opposite side
  const isCliffSide = sideSign === s.cliffSide;
  const gorgeH = isCliffSide
    ? Math.pow(riseNorm, 0.85) * 44 + ridge * 16 + detail
    : -Math.pow(riseNorm, 0.9) * 26 + (macro - 0.5) * 8;

  // - Hairpin: natural mountain slope rising on inner flank, scenic vista drop-off outside
  const hairpinH =
    sideSign > 0
      ? Math.pow(riseNorm, 0.9) * 34 + ridge * 12 + detail
      : -Math.pow(riseNorm, 0.9) * 22 + (macro - 0.5) * 9;

  // - Summit: broad snowy alpine shoulders framing panoramic mountain views
  const summitH = riseNorm * 28 + ridge * 18 + detail;

  const targetOffset =
    valleyH * s.valleyWeight +
    gorgeH * s.gorgeWeight +
    hairpinH * s.hairpinWeight +
    summitH * s.summitWeight;

  // Feather smoothly from roadbed lip (-1.15) into natural mountainside relief over ~24 m,
  // and tuck very outer rim gently downward so ridges blend seamlessly into the real Alps HDRI panorama
  const blend = smoothRange(0, 24, dOut);
  const outerTuck = smoothRange(112, 145, dist) * 22;
  return roadY + lerp(-1.15, targetOffset, blend) - outerTuck;
}

/**
 * Builds one self-contained, seamless 300 m Alpine Pass chunk containing:
 * - Real PBR `asphalt_02` 2-lane road ribbon with crisp lane lines
 * - Stone retaining walls (`cliff_side` PBR)
 * - Automatic steel guardrails, delineator posts & chevron curve warning signs
 * - Seamlessly stitched Triplanar PBR terrain ribbon (`grass` / `cliff` / `snow`)
 * - Multi-tiered Alpha-tested Spruce Pine Trees + PBR Displaced Granite Boulders (`InstancedMesh`)
 */
export function buildAlpineChunk(
  chunkRoad: GeneratedChunkRoad,
  shared: AlpineSharedAssets,
  noiseOriginX: number,
  noiseOriginZ: number,
): BuiltAlpineChunk {
  const { chunkIndex, biome, samples } = chunkRoad;
  const group = new THREE.Group();
  group.name = `AlpineChunk_${chunkIndex}_${biome}`;

  const perChunkDisposables: Array<{ dispose: () => void }> = [];
  const halfW = ALPINE_STREAM_CONFIG.roadWidth * 0.5;
  const n = samples.length; // steps + 1 (includes exact start & end boundary points!)

  // Track accumulated group shift for Floating Origin rebasing
  let groupShiftX = 0;
  let groupShiftY = 0;
  let groupShiftZ = 0;

  // --- 1. Road Asphalt Ribbon (Real Poly Haven `asphalt_02` + crisp markings) ---
  const roadPos: number[] = [];
  const roadUv: number[] = [];
  const roadIdx: number[] = [];

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const vCoord = s.arcDistance / 14; // Seamless UV continuity across chunk boundaries!

    roadPos.push(s.x - s.rx * halfW, s.y + 0.08, s.z - s.rz * halfW);
    roadPos.push(s.x + s.rx * halfW, s.y + 0.08, s.z + s.rz * halfW);
    roadUv.push(0, vCoord);
    roadUv.push(1, vCoord);

    if (i < n - 1) {
      const b = i * 2;
      // Right-handed Y-up winding: right x forward = UP (+Y)
      roadIdx.push(b, b + 1, b + 2);
      roadIdx.push(b + 1, b + 3, b + 2);
    }
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUv, 2));
  roadGeo.setIndex(roadIdx);
  roadGeo.computeVertexNormals();

  const roadMesh = new THREE.Mesh(roadGeo, shared.roadMat);
  roadMesh.receiveShadow = true;
  roadMesh.castShadow = false;
  group.add(roadMesh);
  perChunkDisposables.push(roadGeo);

  // --- 2. Stone Retaining Walls / Embankment Skirts (Real `cliff_side` PBR) ---
  const wallPos: number[] = [];
  const wallUv: number[] = [];
  const wallIdx: number[] = [];
  const shoulderOut = halfW + 0.58;
  const wallDepth = ALPINE_STREAM_CONFIG.retainingWallDepth;

  const appendWallSide = (sideSign: -1 | 1): void => {
    const baseV = wallPos.length / 3;
    for (let i = 0; i < n; i++) {
      const s = samples[i];
      const u = s.arcDistance / 12;
      const ix = s.x + s.rx * halfW * sideSign;
      const iz = s.z + s.rz * halfW * sideSign;
      const ex = s.x + s.rx * shoulderOut * sideSign;
      const ez = s.z + s.rz * shoulderOut * sideSign;

      wallPos.push(ix, s.y + 0.02, iz);
      wallUv.push(u, 0);
      wallPos.push(ex, s.y - 0.05, ez);
      wallUv.push(u, 0.1);
      wallPos.push(ex + s.rx * 2.4 * sideSign, s.y - wallDepth, ez + s.rz * 2.4 * sideSign);
      wallUv.push(u, 2.5);

      if (i < n - 1) {
        const b = baseV + i * 3;
        if (sideSign > 0) {
          wallIdx.push(b, b + 3, b + 1, b + 1, b + 3, b + 4);
          wallIdx.push(b + 1, b + 4, b + 2, b + 2, b + 4, b + 5);
        } else {
          wallIdx.push(b, b + 1, b + 3, b + 1, b + 4, b + 3);
          wallIdx.push(b + 1, b + 2, b + 4, b + 2, b + 5, b + 4);
        }
      }
    }
  };

  appendWallSide(-1);
  appendWallSide(1);

  const wallGeo = new THREE.BufferGeometry();
  wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
  wallGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wallUv, 2));
  wallGeo.setIndex(wallIdx);
  wallGeo.computeVertexNormals();
  const wallMesh = new THREE.Mesh(wallGeo, shared.wallMat);
  wallMesh.receiveShadow = true;
  wallMesh.castShadow = false;
  group.add(wallMesh);
  perChunkDisposables.push(wallGeo);

  // --- 3. Seamlessly Stitched Triplanar PBR Terrain Ribbon ---
  const crossSegs = ALPINE_STREAM_CONFIG.terrainCrossSegments; // Must be even for symmetric road bed
  const leftMax = ALPINE_STREAM_CONFIG.terrainHalfWidthLeft;
  const rightMax = ALPINE_STREAM_CONFIG.terrainHalfWidthRight;

  // Non-linear lateral spacing gives fine vertex density near the road & wide expanse at distance
  const lateralOffsets: number[] = [];
  for (let c = 0; c <= crossSegs; c++) {
    const u = (c / crossSegs) * 2 - 1; // -1 .. +1
    const sign = u < 0 ? -1 : 1;
    const absU = Math.abs(u);
    const maxW = sign < 0 ? leftMax : rightMax;
    lateralOffsets.push(sign * Math.pow(absU, 1.55) * maxW);
  }

  const terPos: number[] = [];
  const terIdx: number[] = [];

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    for (let c = 0; c <= crossSegs; c++) {
      const lat = lateralOffsets[c];
      const wx = s.x + s.rx * lat;
      const wz = s.z + s.rz * lat;
      const absNX = wx + noiseOriginX;
      const absNZ = wz + noiseOriginZ;
      const wy = evalCrossSectionHeight(s.y, lat, absNX, absNZ, s);
      terPos.push(wx, wy, wz);

      if (i < n - 1 && c < crossSegs) {
        const b = i * (crossSegs + 1) + c;
        const bNext = (i + 1) * (crossSegs + 1) + c;
        terIdx.push(b, b + 1, bNext);
        terIdx.push(b + 1, bNext + 1, bNext);
      }
    }
  }

  const terGeo = new THREE.BufferGeometry();
  terGeo.setAttribute('position', new THREE.Float32BufferAttribute(terPos, 3));
  terGeo.setIndex(terIdx);
  terGeo.computeVertexNormals();
  const terMesh = new THREE.Mesh(terGeo, shared.terrainMat);
  terMesh.receiveShadow = true;
  terMesh.castShadow = false;
  group.add(terMesh);
  perChunkDisposables.push(terGeo);

  // --- 4. Guardrails, Delineators & Chevron Curve Warning Signs ---
  const railMats: THREE.Matrix4[] = [];
  const postMats: THREE.Matrix4[] = [];
  const delinMats: THREE.Matrix4[] = [];
  const chevMats: THREE.Matrix4[] = [];
  const tmpMat = new THREE.Matrix4();
  const tmpQuat = new THREE.Quaternion();
  const tmpPos = new THREE.Vector3();
  const tmpScale = new THREE.Vector3(1, 1, 1);
  const upVec = new THREE.Vector3(0, 1, 0);
  const zFwd = new THREE.Vector3(0, 0, 1);
  const dirVec = new THREE.Vector3();
  const railOffset = halfW + 0.45;

  for (let i = 0; i < n - 1; i++) {
    const s = samples[i];
    const next = samples[i + 1];
    const absCurv = Math.abs(s.curvature);
    const isSharp = absCurv > ALPINE_STREAM_CONFIG.guardrailCurvatureThreshold;
    const putDropGuard = s.gorgeWeight > 0.35;

    const sides: (-1 | 1)[] = [];
    if (isSharp && s.curvature < 0) sides.push(-1);
    else if (isSharp && s.curvature > 0) sides.push(1);
    else if (putDropGuard) sides.push(s.cliffSide === 1 ? -1 : 1);
    else if (s.hairpinWeight > 0.45) {
      sides.push(-1, 1);
    }

    for (const side of sides) {
      const p1x = s.x + s.rx * railOffset * side;
      const p1z = s.z + s.rz * railOffset * side;
      const p2x = next.x + next.rx * railOffset * side;
      const p2z = next.z + next.rz * railOffset * side;
      const segLen = Math.hypot(p2x - p1x, next.y - s.y, p2z - p1z);
      dirVec.set(p2x - p1x, next.y - s.y, p2z - p1z).normalize();
      tmpPos.set((p1x + p2x) * 0.5, (s.y + next.y) * 0.5 + 0.68, (p1z + p2z) * 0.5);
      tmpQuat.setFromUnitVectors(zFwd, dirVec);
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

    // Delineator reflector posts along both shoulders
    if (i % 4 === 0) {
      for (const side of [-1, 1] as const) {
        tmpPos.set(
          s.x + s.rx * (halfW + 0.94) * side,
          s.y + 0.52,
          s.z + s.rz * (halfW + 0.94) * side,
        );
        tmpQuat.setFromAxisAngle(upVec, s.heading);
        tmpScale.set(1, 1, 1);
        tmpMat.compose(tmpPos, tmpQuat, tmpScale);
        delinMats.push(tmpMat.clone());
      }
    }

    // Red-and-white chevron curve signs on sharp outer hairpin bends
    if (absCurv > 0.011 && i % 3 === 0) {
      const outerSide: 1 | -1 = s.curvature > 0 ? 1 : -1;
      const sx = s.x + s.rx * (halfW + 1.42) * outerSide;
      const sz = s.z + s.rz * (halfW + 1.42) * outerSide;
      const faceYaw = Math.atan2(-s.tx, -s.tz) + outerSide * 0.28;
      tmpPos.set(sx, s.y + 1.48, sz);
      tmpQuat.setFromAxisAngle(upVec, faceYaw);
      tmpScale.set(1, 1, 1);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      chevMats.push(tmpMat.clone());
    }
  }

  const addInstanced = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    matrices: THREE.Matrix4[],
  ): void => {
    if (matrices.length === 0) return;
    const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) inst.setMatrixAt(i, matrices[i]);
    inst.instanceMatrix.needsUpdate = true;
    inst.receiveShadow = true;
    inst.castShadow = false;
    group.add(inst);
    perChunkDisposables.push(inst);
  };

  addInstanced(shared.railGeo, shared.railMat, railMats);
  addInstanced(shared.postGeo, shared.postMat, postMats);
  addInstanced(shared.delineatorGeo, shared.delineatorMat, delinMats);
  addInstanced(shared.chevronGeo, shared.chevronMat, chevMats);

  // --- 5. Multi-Tiered Alpha-Tested Spruce Pine Trees & PBR Displaced Granite Boulders ---
  const rand = mulberry32(81921 + chunkIndex * 4391);
  const pineData: { x: number; y: number; z: number; yaw: number; scale: number; tint: number }[] = [];
  const rockData: { x: number; y: number; z: number; yaw: number; scale: number; tint: number }[] = [];

  const targetPines = biome === 'valley' ? 76 : biome === 'hairpin' ? 46 : biome === 'gorge' ? 32 : 18;
  const targetRocks = biome === 'gorge' ? 48 : biome === 'hairpin' ? 36 : biome === 'summit' ? 32 : 22;

  for (let attempt = 0; attempt < targetPines * 3 && pineData.length < targetPines; attempt++) {
    const sIdx = Math.floor(rand() * (n - 1));
    const s = samples[sIdx];
    const side = rand() < 0.5 ? -1 : 1;
    const lat = side * (halfW + 10 + Math.pow(rand(), 0.78) * 128);
    const wx = s.x + s.rx * lat;
    const wz = s.z + s.rz * lat;
    const wy = evalCrossSectionHeight(s.y, lat, wx + noiseOriginX, wz + noiseOriginZ, s);
    // Keep conifers below alpine snowline & off extreme sheer gorge walls
    if (wy > 108) continue;
    if (s.gorgeWeight > 0.5 && side === s.cliffSide && Math.abs(lat) < 42) continue;

    pineData.push({
      x: wx,
      y: wy - 0.35,
      z: wz,
      yaw: rand() * Math.PI * 2,
      scale: 0.78 + rand() * 0.76,
      tint: 0.78 + rand() * 0.38,
    });
  }

  for (let attempt = 0; attempt < targetRocks * 2 && rockData.length < targetRocks; attempt++) {
    const sIdx = Math.floor(rand() * (n - 1));
    const s = samples[sIdx];
    const side = rand() < 0.5 ? -1 : 1;
    const lat = side * (halfW + 4.8 + Math.pow(rand(), 1.15) * 95);
    const wx = s.x + s.rx * lat;
    const wz = s.z + s.rz * lat;
    const wy = evalCrossSectionHeight(s.y, lat, wx + noiseOriginX, wz + noiseOriginZ, s);

    rockData.push({
      x: wx,
      y: wy - 0.4,
      z: wz,
      yaw: rand() * Math.PI * 2,
      scale: Math.abs(lat) < 22 ? 0.65 + rand() * 1.1 : 1.15 + rand() * 2.8,
      tint: 0.76 + rand() * 0.38,
    });
  }

  if (pineData.length > 0) {
    const tiers = 7;
    const trunkInst = new THREE.InstancedMesh(shared.pineTrunkGeo, shared.pineTrunkMat, pineData.length);
    const boughInst = new THREE.InstancedMesh(
      shared.pineBoughGeo,
      shared.pineBoughMat,
      pineData.length * tiers,
    );
    trunkInst.castShadow = false;
    boughInst.castShadow = false;
    boughInst.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const tmpColor = new THREE.Color();

    let bIdx = 0;
    for (let i = 0; i < pineData.length; i++) {
      const p = pineData[i];
      dummy.position.set(p.x, p.y + 2.6 * p.scale, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(p.scale, p.scale * 1.65, p.scale);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);

      // Stack 7 lush closely layered, tapering alpha-tested spruce needle bough tiers!
      for (let t = 0; t < tiers; t++) {
        const tf = t / (tiers - 1);
        const radiusScale = lerp(1.22, 0.28, tf) * p.scale;
        const heightY = p.y + (2.35 + t * 1.35) * p.scale;
        dummy.position.set(p.x, heightY, p.z);
        dummy.rotation.set(0, p.yaw + t * 1.17, 0);
        dummy.scale.set(radiusScale, (1.05 + tf * 0.22) * p.scale, radiusScale);
        dummy.updateMatrix();
        boughInst.setMatrixAt(bIdx, dummy.matrix);

        tmpColor.setRGB(
          clamp01(0.68 * p.tint + tf * 0.14),
          clamp01(0.92 * p.tint + tf * 0.1),
          clamp01(0.72 * p.tint + tf * 0.08),
        );
        boughInst.setColorAt(bIdx, tmpColor);
        bIdx++;
      }
    }

    trunkInst.instanceMatrix.needsUpdate = true;
    boughInst.instanceMatrix.needsUpdate = true;
    if (boughInst.instanceColor) boughInst.instanceColor.needsUpdate = true;
    group.add(trunkInst, boughInst);
    perChunkDisposables.push(trunkInst, boughInst);
  }

  if (rockData.length > 0) {
    const rockInst = new THREE.InstancedMesh(shared.rockGeo, shared.rockMat, rockData.length);
    rockInst.castShadow = false;
    rockInst.receiveShadow = true;
    const dummy = new THREE.Object3D();
    const tmpColor = new THREE.Color();

    for (let i = 0; i < rockData.length; i++) {
      const r = rockData[i];
      dummy.position.set(r.x, r.y + r.scale * 0.32, r.z);
      dummy.rotation.set(r.yaw * 0.35, r.yaw, r.yaw * 0.22);
      dummy.scale.setScalar(r.scale);
      dummy.updateMatrix();
      rockInst.setMatrixAt(i, dummy.matrix);
      tmpColor.setScalar(r.tint);
      rockInst.setColorAt(i, tmpColor);
    }
    rockInst.instanceMatrix.needsUpdate = true;
    if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
    group.add(rockInst);
    perChunkDisposables.push(rockInst);
  }

  const shiftBy = (dx: number, dy: number, dz: number): void => {
    groupShiftX += dx;
    groupShiftY += dy;
    groupShiftZ += dz;
    group.position.set(groupShiftX, groupShiftY, groupShiftZ);
    for (let i = 0; i < samples.length; i++) {
      samples[i].x += dx;
      samples[i].y += dy;
      samples[i].z += dz;
    }
  };

  const sampleAt = (
    x: number,
    z: number,
    hintY?: number,
  ): { sample: RoadSample; distXZ: number; signedLateral: number } | null => {
    let best: RoadSample | null = null;
    let bestScore = Infinity;
    let bestDist = Infinity;

    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      const dx = x - s.x;
      const dz = z - s.z;
      const d2 = dx * dx + dz * dz;
      const yPen = hintY !== undefined ? Math.pow(s.y - hintY, 2) * 0.35 : 0;
      const sc = d2 + yPen;
      if (sc < bestScore) {
        bestScore = sc;
        bestDist = Math.sqrt(d2);
        best = s;
      }
    }
    if (!best) return null;
    const signedLateral = (x - best.x) * best.rx + (z - best.z) * best.rz;
    return { sample: best, distXZ: bestDist, signedLateral };
  };

  return {
    chunkIndex,
    biome,
    group,
    samples,
    shiftBy,
    sampleAt,
    dispose: () => {
      for (const d of perChunkDisposables) {
        d.dispose();
      }
    },
  };
}
