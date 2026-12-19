import * as THREE from 'three';
import type { OsmRoad } from './OsmMapBuilder';

export interface BuiltVerticalSlice {
  group: THREE.Group;
  stats: {
    curbBlocks: number;
    bollards: number;
    benches: number;
    awnings: number;
    signs: number;
    crosswalks: number;
  };
  dispose: () => void;
}

const SLICE_LENGTH_METERS = 525;
const BEACHFRONT_ROAD_ID = 154652978;

/**
 * Deterministic 500 m Bangsaen Beachfront Vertical Slice (`บางแสนสาย 1`,
 * roundabout exit `[70.8, -54.0]` southward to `[358.71, 379.41]`).
 *
 * Adds authentic Thai coastal driver-eye-level street furniture using shared
 * `InstancedMesh` batches (keeping draw calls minimal for iPad Safari):
 * - Black & white Thai roadside curbs
 * - White coastal promenade bollards (open sea view corridor)
 * - Sea-facing concrete promenade benches
 * - 3D overhanging Thai shopfront fabric awnings (gives buildings real depth)
 * - Crisp Thai/English road & beach signage (`ถนนบางแสนสาย 1`, `หาดบางแสน`, `40`)
 * - White crosswalk zebra markings at the beachfront transition & key crossings
 */
export class BangsaenVerticalSlice {
  public static build(
    roads: readonly OsmRoad[],
    roundabout: { x: number; z: number } | null,
    maxAnisotropy = 8,
  ): BuiltVerticalSlice | null {
    const beachRoad = roads.find((r) => r.id === BEACHFRONT_ROAD_ID);
    if (!beachRoad || beachRoad.points.length < 2) return null;

    // Normalize road direction so index 0 is the roundabout corner `[70.8, -54.0]` going South
    const orderedPts =
      beachRoad.points[0][1] <= beachRoad.points[beachRoad.points.length - 1][1]
        ? beachRoad.points
        : beachRoad.points.slice().reverse();

    const slicePts = this.clipPolylineByDistance(orderedPts, SLICE_LENGTH_METERS);
    if (slicePts.length < 2) return null;

    const halfRoadW = Math.max(beachRoad.width * 0.5, 5.5);

    const group = new THREE.Group();
    group.name = 'BangsaenVerticalSlice_500m';

    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    const textures: THREE.Texture[] = [];

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      materials.push(m);
      return m;
    };
    const trackTex = <T extends THREE.Texture>(t: T): T => {
      textures.push(t);
      return t;
    };

    const curbMatrices: THREE.Matrix4[] = [];
    const bollardMatrices: THREE.Matrix4[] = [];
    const benchMatrices: THREE.Matrix4[] = [];
    const binMatrices: THREE.Matrix4[] = [];
    const awningBuckets: [THREE.Matrix4[], THREE.Matrix4[], THREE.Matrix4[]] = [[], [], []];
    const crosswalkMatrices: THREE.Matrix4[] = [];

    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const euler = new THREE.Euler();
    const yAxis = new THREE.Vector3(0, 1, 0);

    // Deterministic sample along slicePts
    const sampleAlong = (
      spacing: number,
      startOffset: number,
      cb: (
        x: number,
        z: number,
        ux: number,
        uz: number,
        seaX: number,
        seaZ: number,
        dist: number,
        idx: number,
      ) => void,
    ): void => {
      let accum = startOffset;
      let totalDist = 0;
      let idx = 0;
      for (let i = 0; i < slicePts.length - 1; i++) {
        const a = slicePts[i];
        const b = slicePts[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const segLen = Math.hypot(dx, dz);
        if (segLen < 0.2) continue;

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
        while (d <= segLen) {
          cb(a[0] + ux * d, a[1] + uz * d, ux, uz, seaX, seaZ, totalDist + d, idx);
          idx++;
          d += spacing;
        }
        accum = d - segLen;
        totalDist += segLen;
      }
    };

    // 1. Thai Black-and-White Roadside Curbs (both edges of the 520 m beachfront promenade)
    sampleAlong(4.0, 4.0, (x, z, ux, uz, seaX, seaZ, dist) => {
      if (dist < 14) return; // keep roundabout corner entrance smooth
      const rotY = Math.atan2(ux, uz);
      quat.setFromAxisAngle(yAxis, rotY);
      scale.set(1, 1, 1);

      // Seaward curb bordering the red-grey promenade
      pos.set(x + seaX * (halfRoadW + 0.14), 0.055, z + seaZ * (halfRoadW + 0.14));
      curbMatrices.push(new THREE.Matrix4().compose(pos, quat, scale));

      // Inland curb bordering the shopfront sidewalk
      pos.set(x - seaX * (halfRoadW + 0.14), 0.055, z - seaZ * (halfRoadW + 0.14));
      curbMatrices.push(new THREE.Matrix4().compose(pos, quat, scale));
    });

    // 2. White Coastal Promenade Bollards (rhythm preserves wide open sea view corridors)
    sampleAlong(6.5, 16.0, (x, z, ux, uz, seaX, seaZ, _dist, idx) => {
      // Leave periodic open sandy beach access gaps
      if (idx % 7 === 3 || idx % 7 === 4) return;
      const px = x + seaX * (halfRoadW + 2.85);
      const pz = z + seaZ * (halfRoadW + 2.85);
      pos.set(px, 0, pz);
      quat.setFromAxisAngle(yAxis, Math.atan2(ux, uz));
      scale.set(1, 1, 1);
      bollardMatrices.push(new THREE.Matrix4().compose(pos, quat, scale));
    });

    // 3. Sea-Facing Concrete Benches & Coastal Bins along the seaside promenade
    sampleAlong(22.0, 26.0, (x, z, _ux, _uz, seaX, seaZ, _dist, idx) => {
      // Bench facing the Gulf of Thailand (front +Z aligned to seaward direction)
      const bx = x + seaX * (halfRoadW + 1.85);
      const bz = z + seaZ * (halfRoadW + 1.85);
      const faceSeaYaw = Math.atan2(seaX, seaZ);
      pos.set(bx, 0, bz);
      quat.setFromAxisAngle(yAxis, faceSeaYaw);
      scale.set(1, 1, 1);
      benchMatrices.push(new THREE.Matrix4().compose(pos, quat, scale));

      // Place a tidy coastal waste bin beside every second bench
      if (idx % 2 === 0) {
        const tx = bx - seaZ * 1.65;
        const tz = bz + seaX * 1.65;
        pos.set(tx, 0, tz);
        scale.set(1, 1, 1);
        binMatrices.push(new THREE.Matrix4().compose(pos, quat, scale));
      }
    });

    // 4. 3D Projecting Thai Shopfront Fabric Awnings (adds real overhang depth along shop side)
    sampleAlong(13.2, 22.0, (x, z, _ux, _uz, seaX, seaZ, dist, idx) => {
      if (dist < 18) return;
      const inlandX = -seaX;
      const inlandZ = -seaZ;
      const ax = x + inlandX * (halfRoadW + 2.85);
      const az = z + inlandZ * (halfRoadW + 2.85);
      if (roundabout && Math.hypot(ax - roundabout.x, az - roundabout.z) < 28) return;

      // Occasional narrow gap matches alleyway rhythm
      const h = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1;
      if (h < 0.14) return;

      const faceRoadYaw = Math.atan2(seaX, seaZ);
      euler.set(0.24, faceRoadYaw, 0, 'YXZ'); // Sloped awning angled gracefully toward the road
      quat.setFromEuler(euler);
      pos.set(ax, 3.05 + (h > 0.65 ? 0.35 : 0), az);
      scale.set(7.6 + h * 3.0, 0.12, 2.35);
      awningBuckets[idx % 3].push(new THREE.Matrix4().compose(pos, quat, scale));
    });

    // 5. Crisp White Crosswalk Zebra Stripes at key crossings along the 500 m slice
    const crosswalkDistances = [18, 158, 315, 472];
    for (const targetDist of crosswalkDistances) {
      const sample = this.samplePointAtDistance(slicePts, targetDist);
      if (!sample) continue;
      const rotY = Math.atan2(sample.ux, sample.uz);
      quat.setFromAxisAngle(yAxis, rotY);
      scale.set(1, 1, 1);

      const stripeCount = 7;
      for (let s = 0; s < stripeCount; s++) {
        const lat = (s - (stripeCount - 1) * 0.5) * 1.15;
        const sx = sample.x + sample.seaX * lat;
        const sz = sample.z + sample.seaZ * lat;
        pos.set(sx, 0.008, sz);
        crosswalkMatrices.push(new THREE.Matrix4().compose(pos, quat, scale));
      }
    }

    // --- Build shared InstancedMesh layers ---
    const curbTex = trackTex(this.createCurbTexture(maxAnisotropy));
    const curbGeo = trackGeo(new THREE.BoxGeometry(0.28, 0.16, 3.92));
    const curbMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: curbTex,
        roughness: 0.85,
        metalness: 0.02,
      }),
    );
    this.mountInstanced('SliceThaiCurbs', curbGeo, curbMat, curbMatrices, group, false, true);

    const bollardGeo = trackGeo(new THREE.CylinderGeometry(0.085, 0.1, 0.82, 8));
    bollardGeo.translate(0, 0.41, 0);
    const bollardMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xeef0ee,
        roughness: 0.72,
        metalness: 0.05,
      }),
    );
    this.mountInstanced('SliceBollards', bollardGeo, bollardMat, bollardMatrices, group, false, true);

    // Concrete seaside bench (top seat + subtle backrest feel built from merged BufferGeometry)
    const benchGeo = trackGeo(new THREE.BoxGeometry(1.75, 0.46, 0.52));
    benchGeo.translate(0, 0.23, 0);
    const benchMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc8c3b8,
        roughness: 0.88,
        metalness: 0.02,
      }),
    );
    this.mountInstanced('SliceSeasideBenches', benchGeo, benchMat, benchMatrices, group, true, true);

    const binGeo = trackGeo(new THREE.CylinderGeometry(0.21, 0.19, 0.72, 10));
    binGeo.translate(0, 0.36, 0);
    const binMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b6e82,
        roughness: 0.65,
        metalness: 0.12,
      }),
    );
    this.mountInstanced('SliceBins', binGeo, binMat, binMatrices, group, false, true);

    // 3D Overhanging striped Thai coastal shop awnings (3 color palettes)
    const awningBoxGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
    const awningPalettes: readonly [string, string][] = [
      ['#1e6a82', '#f4f2ec'],
      ['#b85442', '#f7f1e6'],
      ['#2d6250', '#f4f3ee'],
    ];
    let totalAwnings = 0;
    for (let i = 0; i < 3; i++) {
      const tex = trackTex(this.createAwningStripeTexture(awningPalettes[i][0], awningPalettes[i][1], maxAnisotropy));
      const mat = trackMat(
        new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.86,
          metalness: 0.0,
        }),
      );
      this.mountInstanced(
        `SliceShopAwnings_${i + 1}`,
        awningBoxGeo,
        mat,
        awningBuckets[i],
        group,
        false,
        true,
      );
      totalAwnings += awningBuckets[i].length;
    }

    const crosswalkGeo = trackGeo(new THREE.PlaneGeometry(0.46, 3.2));
    crosswalkGeo.rotateX(-Math.PI / 2);
    const crosswalkMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf1f3f5,
        roughness: 0.78,
        metalness: 0.0,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    this.mountInstanced(
      'SliceCrosswalks',
      crosswalkGeo,
      crosswalkMat,
      crosswalkMatrices,
      group,
      false,
      true,
    );

    // 6. Authentic Thai/English Roadside Signage (4 crisp hero signs along the 500 m slice)
    const poleGeo = trackGeo(new THREE.CylinderGeometry(0.05, 0.055, 3.4, 8));
    poleGeo.translate(0, 1.7, 0);
    const poleMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc2c6ca,
        roughness: 0.45,
        metalness: 0.65,
      }),
    );

    const signSpecs: readonly {
      dist: number;
      side: 'sea' | 'inland';
      title: string;
      subtitle: string;
      bg: string;
      border: string;
      w: number;
      h: number;
      y: number;
    }[] = [
      {
        dist: 24,
        side: 'sea',
        title: 'หาดบางแสน',
        subtitle: 'BANGSAEN BEACH',
        bg: '#15598a',
        border: '#f4f7fa',
        w: 2.3,
        h: 0.92,
        y: 2.95,
      },
      {
        dist: 48,
        side: 'inland',
        title: 'ถนนบางแสนสาย 1',
        subtitle: 'BANGSAEN SAI 1 RD.',
        bg: '#1f6a45',
        border: '#f4f7fa',
        w: 2.45,
        h: 0.88,
        y: 3.15,
      },
      {
        dist: 175,
        side: 'inland',
        title: 'จำกัดความเร็ว 40',
        subtitle: 'BEACHFRONT ZONE',
        bg: '#a82a2a',
        border: '#ffffff',
        w: 1.55,
        h: 0.95,
        y: 2.95,
      },
      {
        dist: 355,
        side: 'sea',
        title: 'หาดวอนนภา →',
        subtitle: 'WONNAPHA BEACH',
        bg: '#15598a',
        border: '#f4f7fa',
        w: 2.2,
        h: 0.88,
        y: 2.95,
      },
    ];

    let placedSigns = 0;
    for (const spec of signSpecs) {
      const sample = this.samplePointAtDistance(slicePts, spec.dist);
      if (!sample) continue;

      const signGroup = new THREE.Group();
      const sideSign = spec.side === 'sea' ? 1 : -1;
      const offset = halfRoadW + (spec.side === 'sea' ? 1.5 : 1.7);
      signGroup.position.set(
        sample.x + sample.seaX * sideSign * offset,
        0,
        sample.z + sample.seaZ * sideSign * offset,
      );
      // Face oncoming drivers heading South from the roundabout
      signGroup.rotation.y = Math.atan2(-sample.ux, -sample.uz);

      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.castShadow = false;
      signGroup.add(pole);

      const boardTex = trackTex(
        this.createThaiSignTexture(spec.title, spec.subtitle, spec.bg, spec.border, maxAnisotropy),
      );
      const boardGeo = trackGeo(new THREE.BoxGeometry(spec.w, spec.h, 0.08));
      const boardMat = trackMat(
        new THREE.MeshStandardMaterial({
          map: boardTex,
          roughness: 0.42,
          metalness: 0.08,
        }),
      );
      const boardSideMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xd0d4d8,
          roughness: 0.55,
          metalness: 0.4,
        }),
      );
      const board = new THREE.Mesh(boardGeo, [
        boardSideMat,
        boardSideMat,
        boardSideMat,
        boardSideMat,
        boardMat,
        boardMat,
      ]);
      board.position.y = spec.y;
      signGroup.add(board);

      group.add(signGroup);
      placedSigns++;
    }

    const dispose = (): void => {
      for (const t of textures) t.dispose();
      for (const m of materials) m.dispose();
      for (const g of geometries) g.dispose();
      group.clear();
    };

    return {
      group,
      stats: {
        curbBlocks: curbMatrices.length,
        bollards: bollardMatrices.length,
        benches: benchMatrices.length,
        awnings: totalAwnings,
        signs: placedSigns,
        crosswalks: crosswalkMatrices.length,
      },
      dispose,
    };
  }

  private static mountInstanced(
    name: string,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    matrices: THREE.Matrix4[],
    parent: THREE.Group,
    castShadow: boolean,
    receiveShadow: boolean,
  ): void {
    if (matrices.length === 0) return;
    const mesh = new THREE.InstancedMesh(geo, mat, matrices.length);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    for (let i = 0; i < matrices.length; i++) {
      mesh.setMatrixAt(i, matrices[i]);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    parent.add(mesh);
  }

  private static clipPolylineByDistance(
    points: readonly [number, number][],
    maxDist: number,
  ): [number, number][] {
    const out: [number, number][] = [[points[0][0], points[0][1]]];
    let accum = 0;
    for (let i = 1; i < points.length; i++) {
      const prev = points[i - 1];
      const curr = points[i];
      const seg = Math.hypot(curr[0] - prev[0], curr[1] - prev[1]);
      if (accum + seg >= maxDist) {
        const remain = maxDist - accum;
        const t = seg > 0 ? remain / seg : 0;
        out.push([prev[0] + (curr[0] - prev[0]) * t, prev[1] + (curr[1] - prev[1]) * t]);
        break;
      }
      out.push([curr[0], curr[1]]);
      accum += seg;
    }
    return out;
  }

  private static samplePointAtDistance(
    points: readonly [number, number][],
    targetDist: number,
  ): { x: number; z: number; ux: number; uz: number; seaX: number; seaZ: number } | null {
    let accum = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const seg = Math.hypot(dx, dz);
      if (seg < 0.2) continue;
      if (accum + seg >= targetDist) {
        const t = (targetDist - accum) / seg;
        const ux = dx / seg;
        const uz = dz / seg;
        let seaX = -uz;
        let seaZ = ux;
        if (seaX > 0) {
          seaX = -seaX;
          seaZ = -seaZ;
        }
        return {
          x: a[0] + dx * t,
          z: a[1] + dz * t,
          ux,
          uz,
          seaX,
          seaZ,
        };
      }
      accum += seg;
    }
    return null;
  }

  private static createCurbTexture(maxAnisotropy: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 32;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const stripes = 4;
      const w = canvas.width / stripes;
      for (let i = 0; i < stripes; i++) {
        ctx.fillStyle = i % 2 === 0 ? '#ebedf0' : '#23262b';
        ctx.fillRect(i * w, 0, w, canvas.height);
      }
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(0, canvas.height - 5, canvas.width, 5);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, maxAnisotropy);
    return tex;
  }

  private static createAwningStripeTexture(
    primary: string,
    secondary: string,
    maxAnisotropy: number,
  ): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const stripeW = 24;
      let idx = 0;
      for (let x = 0; x < canvas.width; x += stripeW) {
        ctx.fillStyle = idx % 2 === 0 ? primary : secondary;
        ctx.fillRect(x, 0, stripeW, canvas.height);
        idx++;
      }
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(0, canvas.height - 10, canvas.width, 10);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, maxAnisotropy);
    return tex;
  }

  private static createThaiSignTexture(
    title: string,
    subtitle: string,
    bg: string,
    border: string,
    maxAnisotropy: number,
  ): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 192;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = border;
      ctx.lineWidth = 8;
      ctx.strokeRect(10, 10, canvas.width - 20, canvas.height - 20);

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 48px "Sarabun", "Tahoma", "Segoe UI", sans-serif';
      ctx.fillText(title, canvas.width * 0.5, 78);

      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.font = '700 26px "Segoe UI", "Helvetica Neue", Arial, sans-serif';
      ctx.fillText(subtitle, canvas.width * 0.5, 134);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, maxAnisotropy);
    return tex;
  }
}
