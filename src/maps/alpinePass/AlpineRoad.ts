import * as THREE from 'three';
import type { OsmMapData } from '../../world/OsmMapBuilder';
import {
  ALPINE_PALETTE,
  ALPINE_ROAD_CONFIG,
  type AlpineLobbyPoses,
  type RoadSample,
} from './types';

/**
 * Hand-crafted Swiss Alpine Pass closed-loop control points (Furka / Susten Pass inspired).
 * Features:
 * - Fast valley approach straight overlooking Lauterbrunnen-style snow peaks
 * - 4 sweeping Furka-style hairpin switchbacks climbing ~84 m with >= 28 m turning radii
 * - High summit panorama ridge straight with crisp mountain views
 * - Flowing fast alpine descent back into the green valley floor
 * All adjacent switchback tiers maintain >= 54 m horizontal separation so retaining walls
 * and guardrails never clip into neighboring road decks.
 */
const PASS_CONTROL_POINTS: readonly [number, number, number][] = [
  // Valley meadow start / fast straight (facing north-east toward the summit massif)
  [-420, 18, 250],
  [-300, 18, 255],
  [-170, 20, 250],
  [-50, 24, 232],
  [55, 30, 196],

  // Hairpin 1 (Outer right climb, wide ~38m radius)
  [135, 36, 155],
  [175, 42, 112],
  [158, 48, 66],
  [92, 54, 48],

  // Switchback straight 2 (heading west across the cliff face)
  [-10, 58, 60],
  [-120, 62, 66],
  [-210, 66, 52],

  // Hairpin 2 (Left switchback overlooking valley)
  [-272, 72, 22],
  [-288, 78, -22],
  [-248, 84, -62],
  [-170, 88, -66],

  // Switchback straight 3 (climbing east toward summit)
  [-65, 92, -60],
  [52, 96, -54],
  [148, 100, -72],

  // Hairpin 3 (Upper sweeping cliffside hairpin)
  [218, 104, -108],
  [244, 108, -156],
  [208, 112, -206],
  [130, 114, -224],

  // Summit Panorama Ridge (high-speed scenic crest)
  [20, 114, -228],
  [-110, 110, -226],
  [-235, 102, -214],

  // Fast sweeping west alpine descent
  [-350, 88, -190],
  [-445, 72, -142],
  [-508, 56, -70],
  [-528, 42, 24],
  [-514, 30, 118],
  [-482, 22, 198],
];

const SPATIAL_CELL_SIZE = 44;

export interface BuiltAlpineRoad {
  group: THREE.Group;
  samples: readonly RoadSample[];
  totalLengthMeters: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  lobbyPoses: AlpineLobbyPoses;
  /** Finds closest road sample to (x, z), optionally preferring elevation near hintY for switchbacks. */
  findClosestSample: (
    x: number,
    z: number,
    hintY?: number,
  ) => { sample: RoadSample; distXZ: number; signedLateral: number } | null;
  toMinimapData: () => OsmMapData;
  dispose: () => void;
}

function createRoadAsphaltTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 512;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Base weathered Swiss mountain asphalt
  ctx.fillStyle = '#33363c';
  ctx.fillRect(0, 0, w, h);

  // Subtle aggregate grain noise (fast deterministic pseudo-random)
  let seed = 1337;
  const rand = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 36000; i++) {
    const x = Math.floor(rand() * w);
    const y = Math.floor(rand() * h);
    const v = 38 + Math.floor(rand() * 34);
    ctx.fillStyle = `rgb(${v},${v + 1},${v + 3})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Subtle darker wheel-track polishing in both lanes
  const drawTrack = (cx: number): void => {
    const grad = ctx.createLinearGradient(cx - 42, 0, cx + 42, 0);
    grad.addColorStop(0, 'rgba(18, 20, 24, 0)');
    grad.addColorStop(0.5, 'rgba(18, 20, 24, 0.24)');
    grad.addColorStop(1, 'rgba(18, 20, 24, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - 42, 0, 84, h);
  };
  drawTrack(w * 0.24);
  drawTrack(w * 0.36);
  drawTrack(w * 0.64);
  drawTrack(w * 0.76);

  // Crisp subtle shoulder dust/gravel border
  const leftEdge = ctx.createLinearGradient(0, 0, 34, 0);
  leftEdge.addColorStop(0, 'rgba(105, 108, 104, 0.55)');
  leftEdge.addColorStop(1, 'rgba(105, 108, 104, 0)');
  ctx.fillStyle = leftEdge;
  ctx.fillRect(0, 0, 34, h);

  const rightEdge = ctx.createLinearGradient(w, 0, w - 34, 0);
  rightEdge.addColorStop(0, 'rgba(105, 108, 104, 0.55)');
  rightEdge.addColorStop(1, 'rgba(105, 108, 104, 0)');
  ctx.fillStyle = rightEdge;
  ctx.fillRect(w - 34, 0, 34, h);

  // Solid crisp white outer lane edge lines
  ctx.fillStyle = 'rgba(235, 238, 242, 0.92)';
  ctx.fillRect(36, 0, 12, h);
  ctx.fillRect(w - 48, 0, 12, h);

  // Dashed warm yellow alpine center divider line
  ctx.fillStyle = 'rgba(232, 186, 68, 0.94)';
  const dashCount = 4;
  const step = h / dashCount;
  for (let i = 0; i < dashCount; i++) {
    ctx.fillRect(w / 2 - 5, i * step + step * 0.14, 10, step * 0.48);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  return tex;
}

function createStoneWallTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#5e5d59';
  ctx.fillRect(0, 0, size, size);

  let seed = 4201;
  const rand = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const rows = 8;
  const rowH = size / rows;
  for (let r = 0; r < rows; r++) {
    let x = r % 2 === 0 ? 0 : -24;
    while (x < size) {
      const bw = 38 + Math.floor(rand() * 28);
      const tone = 96 + Math.floor(rand() * 44);
      const warm = Math.floor((rand() - 0.5) * 14);
      ctx.fillStyle = `rgb(${tone + warm},${tone},${tone - Math.floor(warm * 0.5)})`;
      ctx.fillRect(x + 2, r * rowH + 2, bw - 4, rowH - 4);
      x += bw;
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(4, maxAnisotropy);
  return tex;
}

function createChevronSignTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#f2f4f7';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#d32929';
  ctx.beginPath();
  ctx.moveTo(22, 0);
  ctx.lineTo(74, 0);
  ctx.lineTo(114, h / 2);
  ctx.lineTo(74, h);
  ctx.lineTo(22, h);
  ctx.lineTo(62, h / 2);
  ctx.closePath();
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildCurveSamples(): { samples: RoadSample[]; totalLength: number } {
  const vectors = PASS_CONTROL_POINTS.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const curve = new THREE.CatmullRomCurve3(vectors, true, 'catmullrom', 0.45);
  const totalLength = curve.getLength();
  const count = ALPINE_ROAD_CONFIG.samples;
  const rawPts = curve.getSpacedPoints(count); // count + 1 points, last === first

  const samples: RoadSample[] = [];
  for (let i = 0; i < count; i++) {
    const prev = rawPts[(i - 1 + count) % count];
    const curr = rawPts[i];
    const next = rawPts[(i + 1) % count];

    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const dz = next.z - prev.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    const tx = dx / len;
    const ty = dy / len;
    const tz = dz / len;

    const horizLen = Math.hypot(dx, dz) || 1;
    const htx = dx / horizLen;
    const htz = dz / horizLen;
    // Right perpendicular to horizontal forward (htx, htz)
    const rx = -htz;
    const rz = htx;

    // Heading convention: 0 faces -Z, positive turns left (+CCW around Y)
    const heading = Math.atan2(-htx, -htz);

    // Estimate signed curvature using 2-step chords
    const back = rawPts[(i - 3 + count) % count];
    const fwd = rawPts[(i + 3) % count];
    const v1x = curr.x - back.x;
    const v1z = curr.z - back.z;
    const v2x = fwd.x - curr.x;
    const v2z = fwd.z - curr.z;
    const l1 = Math.hypot(v1x, v1z) || 1;
    const l2 = Math.hypot(v2x, v2z) || 1;
    const cross = (v1x * v2z - v1z * v2x) / (l1 * l2);
    const arcStep = (l1 + l2) * 0.5 || 1;
    // Positive cross in XZ (right-handed Y-up) => right turn; flip sign so +left / -right
    const curvature = -cross / arcStep;

    samples.push({
      index: i,
      distance: (i / count) * totalLength,
      x: curr.x,
      y: curr.y,
      z: curr.z,
      tx,
      ty,
      tz,
      rx,
      rz,
      curvature,
      heading,
      slope: dy / horizLen,
    });
  }

  return { samples, totalLength };
}

export function buildAlpineRoad(maxAnisotropy: number): BuiltAlpineRoad {
  const group = new THREE.Group();
  group.name = 'AlpinePass_Layer1_Road';

  const { samples, totalLength } = buildCurveSamples();
  const n = samples.length;
  const halfW = ALPINE_ROAD_CONFIG.roadWidth * 0.5;
  const wallDepth = ALPINE_ROAD_CONFIG.retainingWallDepth;

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  // Build spatial grid for O(1) road-elevation queries from Physics & Terrain flattening
  const spatialGrid = new Map<string, number[]>();
  const cellKey = (cx: number, cz: number): string => `${cx},${cz}`;

  for (const s of samples) {
    if (s.x < minX) minX = s.x;
    if (s.x > maxX) maxX = s.x;
    if (s.z < minZ) minZ = s.z;
    if (s.z > maxZ) maxZ = s.z;

    const cx = Math.floor(s.x / SPATIAL_CELL_SIZE);
    const cz = Math.floor(s.z / SPATIAL_CELL_SIZE);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const k = cellKey(cx + dx, cz + dz);
        let list = spatialGrid.get(k);
        if (!list) {
          list = [];
          spatialGrid.set(k, list);
        }
        list.push(s.index);
      }
    }
  }

  const findClosestSample = (
    x: number,
    z: number,
    hintY?: number,
  ): { sample: RoadSample; distXZ: number; signedLateral: number } | null => {
    const cx = Math.floor(x / SPATIAL_CELL_SIZE);
    const cz = Math.floor(z / SPATIAL_CELL_SIZE);
    const candidates = spatialGrid.get(cellKey(cx, cz));

    let best: RoadSample | null = null;
    let bestScore = Infinity;
    let bestDistXZ = Infinity;

    const checkList = candidates ?? [];
    for (let i = 0; i < checkList.length; i++) {
      const s = samples[checkList[i]];
      const dx = x - s.x;
      const dz = z - s.z;
      const d2 = dx * dx + dz * dz;
      // Add gentle elevation penalty when hintY is provided so switchback tiers don't snap together
      const yPenalty = hintY !== undefined ? Math.pow(s.y - hintY, 2) * 0.45 : 0;
      const score = d2 + yPenalty;
      if (score < bestScore) {
        bestScore = score;
        bestDistXZ = Math.sqrt(d2);
        best = s;
      }
    }

    if (!best) return null;
    const signedLateral = (x - best.x) * best.rx + (z - best.z) * best.rz;
    return { sample: best, distXZ: bestDistXZ, signedLateral };
  };

  // --- 1. Main 2-Lane Asphalt Road Ribbon ---
  const roadPos: number[] = [];
  const roadUv: number[] = [];
  const roadIndices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    const vCoord = ((i / n) * totalLength) / 14; // 14 m per dashed stripe cycle

    roadPos.push(s.x - s.rx * halfW, s.y + 0.08, s.z - s.rz * halfW);
    roadPos.push(s.x + s.rx * halfW, s.y + 0.08, s.z + s.rz * halfW);
    roadUv.push(0, vCoord);
    roadUv.push(1, vCoord);

    if (i < n) {
      const base = i * 2;
      // Right-handed Y-up winding: right x forward = UP (+Y)
      roadIndices.push(base, base + 1, base + 2);
      roadIndices.push(base + 1, base + 3, base + 2);
    }
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUv, 2));
  roadGeo.setIndex(roadIndices);
  roadGeo.computeVertexNormals();

  const asphaltTex = createRoadAsphaltTexture(maxAnisotropy);
  const roadMat = new THREE.MeshStandardMaterial({
    map: asphaltTex,
    roughness: 0.78,
    metalness: 0.06,
    envMapIntensity: 0.85,
  });

  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  roadMesh.castShadow = false;
  roadMesh.name = 'AlpineRoadSurface';
  group.add(roadMesh);

  // --- 2. Stone Masonry Retaining Walls / Curb Skirts Along Both Edges ---
  const wallPos: number[] = [];
  const wallUv: number[] = [];
  const wallIdx: number[] = [];
  const shoulderOut = halfW + 0.55;

  const appendWallSide = (sideSign: 1 | -1): void => {
    const baseVertexOffset = wallPos.length / 3;
    for (let i = 0; i <= n; i++) {
      const s = samples[i % n];
      const u = ((i / n) * totalLength) / 10;
      const ex = s.x + s.rx * shoulderOut * sideSign;
      const ez = s.z + s.rz * shoulderOut * sideSign;
      const ix = s.x + s.rx * halfW * sideSign;
      const iz = s.z + s.rz * halfW * sideSign;

      // Top curb lip tucked cleanly beneath asphalt edge (zero raised dark rail artifacts)
      wallPos.push(ix, s.y + 0.02, iz);
      wallUv.push(u, 0);
      // Slight outer bevel shoulder
      wallPos.push(ex, s.y - 0.04, ez);
      wallUv.push(u, 0.08);
      // Retaining wall bottom sunk deep into terrain
      wallPos.push(ex + s.rx * 2.2 * sideSign, s.y - wallDepth, ez + s.rz * 2.2 * sideSign);
      wallUv.push(u, 2.8);

      if (i < n) {
        const b = baseVertexOffset + i * 3;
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

  const stoneTex = createStoneWallTexture(maxAnisotropy);
  const wallMat = new THREE.MeshStandardMaterial({
    map: stoneTex,
    color: ALPINE_PALETTE.stoneWall,
    roughness: 0.92,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  const wallMesh = new THREE.Mesh(wallGeo, wallMat);
  wallMesh.receiveShadow = true;
  wallMesh.castShadow = false;
  wallMesh.name = 'AlpineRetainingWalls';
  group.add(wallMesh);

  // --- 3. Automatic Steel Guardrails on Hairpins & Cliffside Edges ---
  const railMatrices: THREE.Matrix4[] = [];
  const postMatrices: THREE.Matrix4[] = [];
  const delineatorMatrices: THREE.Matrix4[] = [];
  const chevronMatrices: THREE.Matrix4[] = [];
  const tmpMat = new THREE.Matrix4();
  const tmpQuat = new THREE.Quaternion();
  const tmpPos = new THREE.Vector3();
  const tmpScale = new THREE.Vector3(1, 1, 1);
  const upVec = new THREE.Vector3(0, 1, 0);
  const dirVec = new THREE.Vector3();

  const railOffset = halfW + 0.42;

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const next = samples[(i + 1) % n];
    const absCurv = Math.abs(s.curvature);
    const isSharpBend = absCurv > ALPINE_ROAD_CONFIG.guardrailCurvatureThreshold;
    const isElevatedPass = s.y > 42;

    // Place guardrails automatically on outer edge of curves & exposed high cliff sections
    const putLeft = isElevatedPass || (isSharpBend && s.curvature < 0);
    const putRight = isElevatedPass || (isSharpBend && s.curvature > 0);

    const sides: (-1 | 1)[] = [];
    if (putLeft) sides.push(-1);
    if (putRight) sides.push(1);

    for (const side of sides) {
      const p1x = s.x + s.rx * railOffset * side;
      const p1z = s.z + s.rz * railOffset * side;
      const p2x = next.x + next.rx * railOffset * side;
      const p2z = next.z + next.rz * railOffset * side;
      const segLen = Math.hypot(p2x - p1x, next.y - s.y, p2z - p1z);

      dirVec.set(p2x - p1x, next.y - s.y, p2z - p1z).normalize();
      tmpPos.set((p1x + p2x) * 0.5, (s.y + next.y) * 0.5 + 0.68, (p1z + p2z) * 0.5);
      tmpQuat.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dirVec);
      tmpScale.set(1, 1, segLen + 0.16);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      railMatrices.push(tmpMat.clone());

      // Steel I-beam posts every ~2 samples (~6.4 m)
      if (i % 2 === 0) {
        tmpPos.set(p1x, s.y + 0.36, p1z);
        tmpQuat.setFromAxisAngle(upVec, s.heading);
        tmpScale.set(1, 1, 1);
        tmpMat.compose(tmpPos, tmpQuat, tmpScale);
        postMatrices.push(tmpMat.clone());
      }
    }

    // White reflective delineator posts every ~6 samples along outer edge
    if (i % 6 === 0) {
      for (const side of [-1, 1] as const) {
        const px = s.x + s.rx * (halfW + 0.92) * side;
        const pz = s.z + s.rz * (halfW + 0.92) * side;
        tmpPos.set(px, s.y + 0.52, pz);
        tmpQuat.setFromAxisAngle(upVec, s.heading);
        tmpScale.set(1, 1, 1);
        tmpMat.compose(tmpPos, tmpQuat, tmpScale);
        delineatorMatrices.push(tmpMat.clone());
      }
    }

    // Red-and-white chevron curve warning signs on sharp outer hairpin bends
    if (absCurv > 0.0155 && i % 4 === 0) {
      const outerSide: 1 | -1 = s.curvature > 0 ? 1 : -1;
      const sx = s.x + s.rx * (halfW + 1.35) * outerSide;
      const sz = s.z + s.rz * (halfW + 1.35) * outerSide;
      // Face back toward oncoming traffic along tangent
      const faceYaw = Math.atan2(-s.tx, -s.tz) + outerSide * 0.25;
      tmpPos.set(sx, s.y + 1.48, sz);
      tmpQuat.setFromAxisAngle(upVec, faceYaw);
      tmpScale.set(1, 1, 1);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      chevronMatrices.push(tmpMat.clone());
    }
  }

  const railGeo = new THREE.BoxGeometry(0.14, 0.26, 1);
  const railMat = new THREE.MeshStandardMaterial({
    color: ALPINE_PALETTE.guardrailSteel,
    roughness: 0.42,
    metalness: 0.68,
  });
  const railInst = new THREE.InstancedMesh(railGeo, railMat, railMatrices.length);
  railMatrices.forEach((m, idx) => railInst.setMatrixAt(idx, m));
  railInst.receiveShadow = true;
  railInst.castShadow = false;
  railInst.name = 'AlpineGuardrails';
  group.add(railInst);

  const postGeo = new THREE.BoxGeometry(0.12, 0.92, 0.12);
  const postMat = new THREE.MeshStandardMaterial({
    color: 0x6f7782,
    roughness: 0.62,
    metalness: 0.45,
  });
  const postInst = new THREE.InstancedMesh(postGeo, postMat, postMatrices.length);
  postMatrices.forEach((m, idx) => postInst.setMatrixAt(idx, m));
  postInst.receiveShadow = true;
  postInst.castShadow = false;
  group.add(postInst);

  const delinGeo = new THREE.BoxGeometry(0.1, 0.96, 0.1);
  const delinMat = new THREE.MeshStandardMaterial({
    color: 0xf0f2f5,
    roughness: 0.5,
    metalness: 0.05,
  });
  const delinInst = new THREE.InstancedMesh(delinGeo, delinMat, delineatorMatrices.length);
  delineatorMatrices.forEach((m, idx) => delinInst.setMatrixAt(idx, m));
  group.add(delinInst);

  const chevronTex = createChevronSignTexture();
  const chevronGeo = new THREE.BoxGeometry(0.76, 0.76, 0.06);
  const chevronMat = new THREE.MeshStandardMaterial({
    map: chevronTex,
    roughness: 0.4,
    metalness: 0.08,
  });
  const chevronInst = new THREE.InstancedMesh(chevronGeo, chevronMat, chevronMatrices.length);
  chevronMatrices.forEach((m, idx) => chevronInst.setMatrixAt(idx, m));
  group.add(chevronInst);

  // Pick scenic hero spawn & showcase poses right at the dramatic hairpin entrance!
  const hairpinSample = samples[Math.floor(n * 0.2)]; // Hairpin 1 apex climbing toward valley/peaks
  const startSample = samples[Math.floor(n * 0.04)]; // Fast valley straight pointing at Hairpin 1 + peaks
  const showcaseSample = samples[Math.floor(n * 0.54)]; // High summit panorama overlooking hairpins!

  const lobbyPoses: AlpineLobbyPoses = {
    spawn: {
      x: startSample.x,
      y: startSample.y + 0.05,
      z: startSample.z,
      heading: startSample.heading,
    },
    showcase: {
      x: showcaseSample.x,
      y: showcaseSample.y + 0.05,
      z: showcaseSample.z,
      heading: showcaseSample.heading,
    },
    showcaseLookAt: new THREE.Vector3(hairpinSample.x, hairpinSample.y + 18, hairpinSample.z - 90),
    overviewCenter: new THREE.Vector3(-85, 58, -10),
    hairpinStart: new THREE.Vector3(hairpinSample.x + 36, hairpinSample.y + 24, hairpinSample.z + 52),
    hairpinLookAt: new THREE.Vector3(hairpinSample.x - 50, hairpinSample.y + 4, hairpinSample.z - 22),
  };

  // Export clean OsmMapData representation so existing 2D Minimap renders & teleports accurately
  const toMinimapData = (): OsmMapData => {
    const stride = 2;
    const pts: [number, number][] = [];
    for (let i = 0; i <= n; i += stride) {
      const s = samples[i % n];
      pts.push([s.x, s.z]);
    }
    return {
      meta: {
        name: 'ALPINE PASS · SWITZERLAND',
        fetchedAt: new Date().toISOString(),
        bounds: { minX, maxX, minZ, maxZ },
        spawn: {
          x: startSample.x,
          z: startSample.z,
          heading: startSample.heading,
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
          width: ALPINE_ROAD_CONFIG.roadWidth,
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

  const dispose = (): void => {
    roadGeo.dispose();
    asphaltTex.dispose();
    roadMat.dispose();
    wallGeo.dispose();
    stoneTex.dispose();
    wallMat.dispose();
    railGeo.dispose();
    railMat.dispose();
    postGeo.dispose();
    postMat.dispose();
    delinGeo.dispose();
    delinMat.dispose();
    chevronGeo.dispose();
    chevronTex.dispose();
    chevronMat.dispose();
  };

  return {
    group,
    samples,
    totalLengthMeters: totalLength,
    bounds: { minX, maxX, minZ, maxZ },
    lobbyPoses,
    findClosestSample,
    toMinimapData,
    dispose,
  };
}
