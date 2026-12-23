import * as THREE from 'three';
import { BangsaenFrontageBuilder, type BuiltFrontagePass } from './BangsaenFrontageBuilder';
import type { OsmRoad } from './OsmMapBuilder';

export interface BuiltVerticalSlice {
  group: THREE.Group;
  stats: {
    curbBlocks: number;
    pedestrianBollards: number;
    stalls: number;
    benches: number;
    seawallSegments: number;
    coastalRocks: number;
    signs: number;
    crosswalks: number;
  };
  dispose: () => void;
}

export interface CoastalBandWidths {
  /** Green coconut palm median separating Red Khao Sam Muk road from Blue pedestrian walkway */
  readonly palmMedian: number;
  /** East flank of Blue walkway: Thai food / Som Tum canvas stalls */
  readonly stallEast: number;
  /** Unobstructed central pedestrian walking lane (strictly locked at 6.0 m) */
  readonly openWalk: number;
  /** West flank of Blue walkway: Thai seafood / canvas stalls */
  readonly stallWest: number;
  /** Seaward green coconut palm belt bordering golden sand */
  readonly palmWest: number;
  /** Golden Bangsaen sand beach + beach umbrellas */
  readonly sand: number;
}

const SLICE_LENGTH_METERS = 525;
const WONNAPHA_ROAD_ID = 154652978;
const KHAO_SAM_MUK_ROAD_ID = 36817678;

/**
 * Spatial Layout Rev.3 adaptive band solver (Single Source of Truth shared with OsmMapBuilder).
 * Keeps the central open walking lane strictly locked at `6.0 m` and scales surrounding belts
 * proportionally so total width matches `availWidthMeters` (100% fit, zero sea overflow).
 */
export function solveBangsaenCoastalBands(availWidthMeters: number): CoastalBandWidths {
  const openWalk = 6.0;
  const safeAvail = Math.max(availWidthMeters, 32.0);
  const rem = Math.max(safeAvail - openWalk, 20.0);
  const palmMedian = rem * 0.22;
  const stallEast = Math.min(5.5, rem * 0.085);
  const stallWest = Math.min(5.5, rem * 0.085);
  const rem2 = Math.max(safeAvail - openWalk - palmMedian - stallEast - stallWest, 10.0);
  const palmWest = rem2 * 0.31;
  const sand = Math.max(rem2 - palmWest, 6.0);
  return { palmMedian, stallEast, openWalk, stallWest, palmWest, sand };
}

/** Computes exact perpendicular distance from point `(px, pz)` to the clipped OSM coastline. */
export function measurePerpDistToCoast(
  localCoast: readonly [number, number][],
  px: number,
  pz: number,
): number {
  if (localCoast.length < 2) return 70;
  let bestSq = Infinity;
  for (let i = 0; i < localCoast.length - 1; i++) {
    const ax = localCoast[i][0];
    const az = localCoast[i][1];
    const bx = localCoast[i + 1][0];
    const bz = localCoast[i + 1][1];
    const vx = bx - ax;
    const vz = bz - az;
    const l2 = vx * vx + vz * vz;
    const t =
      l2 < 1e-6
        ? 0
        : THREE.MathUtils.clamp(((px - ax) * vx + (pz - az) * vz) / l2, 0, 1);
    const dx = px - (ax + vx * t);
    const dz = pz - (az + vz * t);
    const dSq = dx * dx + dz * dz;
    if (dSq < bestSq) bestSq = dSq;
  }
  return Math.sqrt(bestSq);
}

/**
 * Phase C — Bangsaen Spatial Layout Rev.3 3D Vertical Slice:
 * 1) Upper Bangsaen (NW of roundabout along `36817678`):
 *    - Dedicated car-free Blue Pedestrian Beach Walk (`6.0 m` clear central lane)
 *    - Grounded Thai Som Tum & seafood canvas stalls (4 vertical steel poles + counter + sloped canopy, ZERO floating parts)
 *    - Pedestrian entry bollard barrier strictly outside BOTH Wonnapha & Khao Sam Muk car trajectories
 * 2) Wonnapha Beachfront (South of roundabout along `154652978`):
 *    - Black-and-white Thai curbs + sea-facing concrete benches + crosswalks
 *    - Distinct Wonnapha coastal concrete seawall + safety posts + sculpted coastal granite rock armor
 *    - Zero floating awnings (all standalone unanchored shop awnings removed)
 * 3) Roundabout East Plaza (`?4`):
 *    - Open concrete parking lot with crisp angled bay lines separating road from commercial frontage
 * 4) Grounded Thai/English coastal road signage for all 3 directions.
 */
export class BangsaenVerticalSlice {
  public static build(
    roads: readonly OsmRoad[],
    localCoast: readonly [number, number][],
    roundabout: { x: number; z: number } | null,
    maxAnisotropy = 8,
  ): BuiltVerticalSlice | null {
    const wonnaphaRoad = roads.find((r) => r.id === WONNAPHA_ROAD_ID);
    const ksmRoad = roads.find((r) => r.id === KHAO_SAM_MUK_ROAD_ID);
    if (!wonnaphaRoad && !ksmRoad) return null;

    const group = new THREE.Group();
    group.name = 'BangsaenVerticalSlice_Rev3';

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
    const pedBollardMatrices: THREE.Matrix4[] = [];
    const wonnaphaPostMatrices: THREE.Matrix4[] = [];
    const benchMatrices: THREE.Matrix4[] = [];
    const binMatrices: THREE.Matrix4[] = [];
    const crosswalkMatrices: THREE.Matrix4[] = [];
    const seawallMatrices: THREE.Matrix4[] = [];
    const rockMatricesA: THREE.Matrix4[] = [];
    const rockMatricesB: THREE.Matrix4[] = [];

    // Grounded Thai Food Stall instanced batches (4 poles + cart counter + tables + stools + ice coolers + 3 tent palettes)
    const stallPoleMatrices: THREE.Matrix4[] = [];
    const stallCounterMatrices: THREE.Matrix4[] = [];
    const stallTableMatrices: THREE.Matrix4[] = [];
    const stallStoolRedMatrices: THREE.Matrix4[] = [];
    const stallStoolBlueMatrices: THREE.Matrix4[] = [];
    const stallCoolerRedMatrices: THREE.Matrix4[] = [];
    const stallCoolerBlueMatrices: THREE.Matrix4[] = [];
    const stallCanopyBuckets: [THREE.Matrix4[], THREE.Matrix4[], THREE.Matrix4[]] = [[], [], []];
    let stallCount = 0;

    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const euler = new THREE.Euler();
    const yAxis = new THREE.Vector3(0, 1, 0);

    // =========================================================================
    // PART 1: UPPER BANGSAEN — BLUE PEDESTRIAN BEACH WALK & THAI FOOD STALLS
    // =========================================================================
    let ksmSlicePts: [number, number][] = [];
    if (ksmRoad && ksmRoad.points.length >= 2) {
      // Normalize so index 0 starts near the roundabout `(93.2, -108.2)` heading NW
      const orderedKsm =
        ksmRoad.points[0][1] >= ksmRoad.points[ksmRoad.points.length - 1][1]
          ? ksmRoad.points
          : ksmRoad.points.slice().reverse();
      ksmSlicePts = this.clipPolylineByDistance(orderedKsm, SLICE_LENGTH_METERS);
      const hwRed = ksmRoad.width * 0.5;

      if (ksmSlicePts.length >= 2) {
        // 1A. Build adaptive Blue Pedestrian Walk surface + lighter 6.0m open central walking lane
        const walkOuterGeo = this.buildAdaptiveCorridorRibbon(
          ksmSlicePts,
          localCoast,
          hwRed,
          (b) => [b.palmMedian, b.palmMedian + b.stallEast + b.openWalk + b.stallWest],
          -0.022,
          3.2,
        );
        if (walkOuterGeo) {
          trackGeo(walkOuterGeo);
          const walkTileTex = trackTex(this.createPedestrianTileTexture('#9b9389', '#8a7469', maxAnisotropy));
          const walkMat = trackMat(
            new THREE.MeshStandardMaterial({
              map: walkTileTex,
              roughness: 0.9,
              metalness: 0.02,
            }),
          );
          const walkMesh = new THREE.Mesh(walkOuterGeo, walkMat);
          walkMesh.name = 'SliceBluePedestrianPlaza';
          walkMesh.receiveShadow = true;
          group.add(walkMesh);
        }

        const walkCenterGeo = this.buildAdaptiveCorridorRibbon(
          ksmSlicePts,
          localCoast,
          hwRed,
          (b) => [b.palmMedian + b.stallEast, b.palmMedian + b.stallEast + b.openWalk],
          -0.017,
          3.0,
        );
        if (walkCenterGeo) {
          trackGeo(walkCenterGeo);
          const centerTex = trackTex(this.createPedestrianTileTexture('#c8c2b6', '#b8b1a4', maxAnisotropy));
          const centerMat = trackMat(
            new THREE.MeshStandardMaterial({
              map: centerTex,
              roughness: 0.88,
              metalness: 0.02,
            }),
          );
          const centerMesh = new THREE.Mesh(walkCenterGeo, centerMat);
          centerMesh.name = 'SliceBlueOpenWalkLane';
          centerMesh.receiveShadow = true;
          group.add(centerMesh);
        }

        // 1B. Bollard barrier strictly across the south pedestrian entrance (outside both car paths!)
        const p0 = ksmSlicePts[0];
        const p1 = ksmSlicePts[1];
        const dx0 = p1[0] - p0[0];
        const dz0 = p1[1] - p0[1];
        const len0 = Math.hypot(dx0, dz0) || 1;
        let seaX0 = -dz0 / len0;
        let seaZ0 = dx0 / len0;
        if (seaX0 > 0) {
          seaX0 = -seaX0;
          seaZ0 = -seaZ0;
        }
        const avail0 = measurePerpDistToCoast(localCoast, p0[0], p0[1]) - hwRed;
        const b0 = solveBangsaenCoastalBands(avail0);
        const startDist = hwRed + b0.palmMedian + 0.8;
        const endDist = hwRed + b0.palmMedian + b0.stallEast + b0.openWalk + b0.stallWest - 0.8;
        const bollardCount = 9;
        quat.setFromAxisAngle(yAxis, Math.atan2(dx0 / len0, dz0 / len0));
        scale.set(1, 1, 1);
        for (let k = 0; k < bollardCount; k++) {
          const dLat = THREE.MathUtils.lerp(startDist, endDist, k / (bollardCount - 1));
          // Seated embedded below -0.022 Blue pedestrian plaza ribbon (zero floating gap)
          pos.set(p0[0] + seaX0 * dLat, -0.032, p0[1] + seaZ0 * dLat);
          pedBollardMatrices.push(new THREE.Matrix4().compose(pos, quat, scale));
        }

        // 1C. Organic Clustered Thai Som Tum & Seafood Canvas Stalls (2–4 stalls per cluster alternating
        //     with generous 12–18 m open coastal cross-passages; NEVER uniform robotic spacing!)
        //     Every stall has 4 grounded steel poles, food cart counter, folding table, plastic stools & ice cooler.
        this.sampleAlong(ksmSlicePts, 4.6, 15.0, (x, z, ux, uz, seaX, seaZ, dist, idx) => {
          if (dist > SLICE_LENGTH_METERS - 14) return;
          const avail = measurePerpDistToCoast(localCoast, x, z) - hwRed;
          const b = solveBangsaenCoastalBands(avail);

          // Place stalls on East flank (facing West into walk lane) & West flank (facing East into walk lane)
          const flanks: readonly { centerDist: number; faceSign: number; salt: number; phaseShift: number }[] = [
            { centerDist: hwRed + b.palmMedian + b.stallEast * 0.5, faceSign: 1, salt: 11.3, phaseShift: 0 },
            {
              centerDist: hwRed + b.palmMedian + b.stallEast + b.openWalk + b.stallWest * 0.5,
              faceSign: -1,
              salt: 27.7,
              phaseShift: 14.0,
            },
          ];

          for (const flank of flanks) {
            // Organic cluster rhythm: ~32m cycle with 12–17m active vendor cluster (2–4 stalls) + 15–20m open gap
            const cyclePos = (dist + flank.phaseShift) % 34.0;
            const clusterIdx = Math.floor((dist + flank.phaseShift) / 34.0);
            const clusterLen = 12.0 + this.hash2D(clusterIdx * 3.1 + flank.salt, 7.7) * 6.5;
            if (cyclePos > clusterLen) continue;

            const h1 = this.hash2D(x * 0.71 + flank.salt, z * 0.89);
            const h2 = this.hash2D(z * 0.53, x * 1.17 - flank.salt);
            if (h1 < 0.12) continue;

            const sx = x + seaX * flank.centerDist + ux * (h2 - 0.5) * 0.7;
            const sz = z + seaZ * flank.centerDist + uz * (h2 - 0.5) * 0.7;
            const faceYaw = Math.atan2(seaX * flank.faceSign, seaZ * flank.faceSign);

            // Stall dimensions (length along walkway, depth perpendicular, roof height)
            const stallLen = 3.25 + h2 * 0.85;
            const stallDepth = Math.min(b.stallEast - 0.8, 3.0);
            const poleH = 2.38 + (h1 - 0.5) * 0.14;

            // 4 Grounded vertical steel corner support poles (anchored at y = 0.0 -> poleH)
            const halfL = stallLen * 0.45;
            const halfD = stallDepth * 0.44;
            const cosY = Math.cos(faceYaw);
            const sinY = Math.sin(faceYaw);
            const localToWorld = (lx: number, lz: number): [number, number] => [
              sx + lx * cosY + lz * sinY,
              sz - lx * sinY + lz * cosY,
            ];

            quat.setFromAxisAngle(yAxis, faceYaw);
            // Grounded vertical steel corner poles embedded into -0.022 pedestrian ribbon up to canopy base `poleH`
            for (const lx of [-halfL, halfL]) {
              for (const lz of [-halfD, halfD]) {
                const [wx, wz] = localToWorld(lx, lz);
                pos.set(wx, -0.032, wz);
                scale.set(1, poleH + 0.032, 1);
                stallPoleMatrices.push(new THREE.Matrix4().compose(pos, quat, scale));
              }
            }

            // 1) Grounded Thai Som Tum / seafood food cart counter resting flush on -0.022 plaza
            const [cx, cz] = localToWorld(-halfL * 0.25, halfD * 0.34);
            pos.set(cx, -0.032, cz);
            scale.set(stallLen * 0.52, 0.88, 0.72);
            stallCounterMatrices.push(new THREE.Matrix4().compose(pos, quat, scale));

            // 2) Ice Cooler Box (`ถังน้ำแข็ง` red or blue) seated directly beside food cart
            const [ix, iz] = localToWorld(halfL * 0.48, halfD * 0.34);
            pos.set(ix, -0.032, iz);
            scale.set(0.68, 0.56, 0.48);
            const coolerMat = new THREE.Matrix4().compose(pos, quat, scale);
            if ((idx + clusterIdx) % 2 === 0) stallCoolerRedMatrices.push(coolerMat);
            else stallCoolerBlueMatrices.push(coolerMat);

            // 3) Grounded Folding Dining Table (`โต๊ะ`) & Plastic Stools (`เก้าอี้`) tucked cleanly under canopy
            const [tx, tz] = localToWorld(0.05, -halfD * 0.32);
            pos.set(tx, -0.032, tz);
            scale.set(1.22, 0.72, 0.72);
            stallTableMatrices.push(new THREE.Matrix4().compose(pos, quat, scale));

            for (const stoolOffX of [-0.42, 0.42]) {
              for (const stoolOffZ of [-0.52, 0.52]) {
                const [stx, stz] = localToWorld(0.05 + stoolOffX, -halfD * 0.32 + stoolOffZ);
                pos.set(stx, -0.032, stz);
                scale.set(0.32, 0.44, 0.32);
                const stoolM = new THREE.Matrix4().compose(pos, quat, scale);
                if ((idx + (stoolOffX > 0 ? 1 : 0)) % 2 === 0) stallStoolRedMatrices.push(stoolM);
                else stallStoolBlueMatrices.push(stoolM);
              }
            }

            // 4) Pitched Thai striped canvas tent roof with hanging valance resting squarely ON TOP of all 4 poles
            quat.setFromAxisAngle(yAxis, faceYaw);
            pos.set(sx, poleH, sz);
            scale.set(stallLen + 0.45, 1, stallDepth + 0.45);
            const paletteIdx = (clusterIdx + (flank.faceSign > 0 ? 0 : 1) + Math.floor(h2 * 3)) % 3;
            stallCanopyBuckets[paletteIdx].push(new THREE.Matrix4().compose(pos, quat, scale));
            stallCount++;
          }
        });
      }
    }

    // =========================================================================
    // PART 2: WONNAPHA BEACHFRONT — BRICK PAVER CURBS, SEAWALL & ROCK ARMOR
    // =========================================================================
    let wonnaphaSlicePts: [number, number][] = [];
    if (wonnaphaRoad && wonnaphaRoad.points.length >= 2) {
      const orderedWon =
        wonnaphaRoad.points[0][1] <= wonnaphaRoad.points[wonnaphaRoad.points.length - 1][1]
          ? wonnaphaRoad.points
          : wonnaphaRoad.points.slice().reverse();
      wonnaphaSlicePts = this.clipPolylineByDistance(orderedWon, SLICE_LENGTH_METERS);
      const halfRoadW = wonnaphaRoad.width * 0.5;

      // 2A. Thai Black-and-White Roadside Curbs (base grounded at -0.030 below -0.024 promenade, height = 0.16 m)
      // Leave East edge open along the wide-open roundabout parking lot (dist < 100 m)
      this.sampleAlong(wonnaphaSlicePts, 4.0, 14.0, (x, z, ux, uz, seaX, seaZ, dist) => {
        const rotY = Math.atan2(ux, uz);
        quat.setFromAxisAngle(yAxis, rotY);
        scale.set(1, 1, 1);

        pos.set(x + seaX * (halfRoadW + 0.14), -0.03, z + seaZ * (halfRoadW + 0.14));
        curbMatrices.push(new THREE.Matrix4().compose(pos, quat, scale));

        if (dist >= 100) {
          pos.set(x - seaX * (halfRoadW + 0.14), -0.03, z - seaZ * (halfRoadW + 0.14));
          curbMatrices.push(new THREE.Matrix4().compose(pos, quat, scale));
        }
      });

      // 2B. Wonnapha Coastal Seawall Barrier + Low Safety Guard Posts (distinct from Bangsaen Beach!)
      // Begins smoothly right after the roundabout beachfront corner (dist >= 32 m) so wide sand/umbrellas never continue down Wonnapha
      this.sampleAlong(wonnaphaSlicePts, 5.0, 32.0, (x, z, ux, uz, seaX, seaZ, _dist, idx) => {
        const rotY = Math.atan2(ux, uz);
        quat.setFromAxisAngle(yAxis, rotY);

        // Stepped concrete coastal retaining seawall seated below grade (`y = -0.22 -> +0.58`)
        const wallDist = halfRoadW + 3.4;
        pos.set(x + seaX * wallDist, -0.22, z + seaZ * wallDist);
        scale.set(0.68, 0.8, 5.06);
        seawallMatrices.push(new THREE.Matrix4().compose(pos, quat, scale));

        // White coastal guardrail post along top of seawall every 5m
        if (idx % 2 === 0) {
          pos.set(x + seaX * (wallDist - 0.12), 0.52, z + seaZ * (wallDist - 0.12));
          scale.set(1, 1, 1);
          wonnaphaPostMatrices.push(new THREE.Matrix4().compose(pos, quat, scale));
        }

        // Layered natural coastal granite rock armor sloping seaward from seawall down to waterline
        for (const layer of [0, 1, 2, 3]) {
          const h1 = this.hash2D(x * 0.91 + layer * 13.1, z * 1.13);
          const h2 = this.hash2D(z * 0.67 - layer * 7.3, x * 0.83);
          const h3 = this.hash2D(x * 1.43, z * 0.77 + layer * 5.9);

          const rockDist = wallDist + 1.4 + layer * 3.8 + h1 * 2.0;
          const alongJitter = (h2 - 0.5) * 4.2;
          const rx = x + seaX * rockDist + ux * alongJitter;
          const rz = z + seaZ * rockDist + uz * alongJitter;
          const ry = -0.08 - layer * 0.06 + h3 * 0.16;

          pos.set(rx, ry, rz);
          euler.set(h1 * Math.PI, h2 * Math.PI * 2, h3 * Math.PI);
          quat.setFromEuler(euler);
          const baseRad = 0.88 + h1 * 1.05;
          scale.set(baseRad * (0.9 + h2 * 0.45), baseRad * (0.52 + h3 * 0.35), baseRad * (0.85 + h1 * 0.45));

          const m = new THREE.Matrix4().compose(pos, quat, scale);
          if ((idx + layer) % 2 === 0) rockMatricesA.push(m);
          else rockMatricesB.push(m);
        }
      });

      // 2C. Sea-Facing Concrete Promenade Benches & Coastal Bins along Wonnapha walkway (grounded into -0.024 promenade)
      this.sampleAlong(wonnaphaSlicePts, 24.0, 26.0, (x, z, _ux, _uz, seaX, seaZ, _dist, idx) => {
        const bx = x + seaX * (halfRoadW + 1.8);
        const bz = z + seaZ * (halfRoadW + 1.8);
        const faceSeaYaw = Math.atan2(seaX, seaZ);
        pos.set(bx, -0.032, bz);
        quat.setFromAxisAngle(yAxis, faceSeaYaw);
        scale.set(1, 1, 1);
        benchMatrices.push(new THREE.Matrix4().compose(pos, quat, scale));

        if (idx % 2 === 0) {
          pos.set(bx - seaZ * 1.6, -0.032, bz + seaX * 1.6);
          binMatrices.push(new THREE.Matrix4().compose(pos, quat, scale));
        }
      });

      // 2D. Crisp White Crosswalk Zebra Markings at key crossings
      for (const targetDist of [20, 160, 320, 475]) {
        const sample = this.samplePointAtDistance(wonnaphaSlicePts, targetDist);
        if (!sample) continue;
        quat.setFromAxisAngle(yAxis, Math.atan2(sample.ux, sample.uz));
        scale.set(1, 1, 1);
        for (let s = 0; s < 7; s++) {
          const lat = (s - 3) * 1.15;
          pos.set(sample.x + sample.seaX * lat, 0.008, sample.z + sample.seaZ * lat);
          crosswalkMatrices.push(new THREE.Matrix4().compose(pos, quat, scale));
        }
      }
    }

    // =========================================================================
    // PART 3: GROUND & STREET FRONTAGE PASS (Roundabout Plazas, Parking Lots & Wonnapha Frontage)
    // =========================================================================
    const frontagePass: BuiltFrontagePass | null = BangsaenFrontageBuilder.build(
      roads,
      roundabout,
      maxAnisotropy,
    );
    if (frontagePass) {
      group.add(frontagePass.group);
    }

    // =========================================================================
    // PART 4: MOUNT ALL SHARED INSTANCED MESHES (Minimal Draw Calls for iPad!)
    // =========================================================================
    const curbTex = trackTex(this.createCurbTexture(maxAnisotropy));
    const curbGeo = trackGeo(new THREE.BoxGeometry(0.28, 0.16, 3.92));
    curbGeo.translate(0, 0.08, 0);
    const curbMat = trackMat(new THREE.MeshStandardMaterial({ map: curbTex, roughness: 0.85 }));
    this.mountInstanced('SliceThaiCurbs', curbGeo, curbMat, curbMatrices, group, false, true);

    const pedBollardTex = trackTex(this.createBollardStripeTexture(maxAnisotropy));
    const pedBollardGeo = trackGeo(new THREE.CylinderGeometry(0.095, 0.105, 0.88, 10));
    pedBollardGeo.translate(0, 0.44, 0);
    const pedBollardMat = trackMat(
      new THREE.MeshStandardMaterial({ map: pedBollardTex, roughness: 0.55, metalness: 0.25 }),
    );
    this.mountInstanced(
      'SlicePedestrianBollards',
      pedBollardGeo,
      pedBollardMat,
      pedBollardMatrices,
      group,
      false,
      true,
    );

    const guardPostGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.52, 0.14));
    guardPostGeo.translate(0, 0.26, 0);
    const guardPostMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xeef0ee, roughness: 0.72 }));
    this.mountInstanced(
      'SliceWonnaphaGuardPosts',
      guardPostGeo,
      guardPostMat,
      wonnaphaPostMatrices,
      group,
      false,
      true,
    );

    // Grounded Thai Food Stall Poles + Counters + 3 Striped Canvas Canopies
    const stallPoleGeo = trackGeo(new THREE.CylinderGeometry(0.036, 0.04, 1, 6));
    stallPoleGeo.translate(0, 0.5, 0);
    const stallPoleMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xc4c9ce, roughness: 0.42, metalness: 0.72 }),
    );
    this.mountInstanced('SliceThaiStallPoles', stallPoleGeo, stallPoleMat, stallPoleMatrices, group, false, true);

    const stallCounterGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
    stallCounterGeo.translate(0, 0.5, 0);
    const stallCounterTex = trackTex(this.createStallCounterTexture(maxAnisotropy));
    const stallCounterMat = trackMat(
      new THREE.MeshStandardMaterial({ map: stallCounterTex, roughness: 0.76, metalness: 0.08 }),
    );
    this.mountInstanced(
      'SliceThaiStallCounters',
      stallCounterGeo,
      stallCounterMat,
      stallCounterMatrices,
      group,
      false,
      true,
    );

    // Folding dining tables, plastic stools (red/blue), and Thai ice coolers (red/blue) under each stall
    const stallTableMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xd8dce0, roughness: 0.55, metalness: 0.2 }),
    );
    const stoolRedMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xc93b32, roughness: 0.62, metalness: 0.05 }),
    );
    const stoolBlueMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x1d6ba8, roughness: 0.62, metalness: 0.05 }),
    );
    const coolerRedMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xd1382e, roughness: 0.48, metalness: 0.08 }),
    );
    const coolerBlueMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x1c75bc, roughness: 0.48, metalness: 0.08 }),
    );
    this.mountInstanced('SliceThaiStallTables', stallCounterGeo, stallTableMat, stallTableMatrices, group, false, true);
    this.mountInstanced('SliceThaiStallStoolsRed', stallCounterGeo, stoolRedMat, stallStoolRedMatrices, group, false, true);
    this.mountInstanced('SliceThaiStallStoolsBlue', stallCounterGeo, stoolBlueMat, stallStoolBlueMatrices, group, false, true);
    this.mountInstanced('SliceThaiStallCoolersRed', stallCounterGeo, coolerRedMat, stallCoolerRedMatrices, group, false, true);
    this.mountInstanced('SliceThaiStallCoolersBlue', stallCounterGeo, coolerBlueMat, stallCoolerBlueMatrices, group, false, true);

    const canopyGeo = trackGeo(this.createThaiTentCanopyGeometry());
    const canopyPalettes: readonly [string, string][] = [
      ['#1866a3', '#f4f6f8'], // Classic Thai blue-white canvas tent
      ['#c2463a', '#f7f3eb'], // Street-food red-cream awning
      ['#267252', '#f4f5f0'], // Coastal green-white canopy
    ];
    for (let c = 0; c < 3; c++) {
      const tex = trackTex(
        this.createAwningStripeTexture(canopyPalettes[c][0], canopyPalettes[c][1], maxAnisotropy),
      );
      const mat = trackMat(
        new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, side: THREE.DoubleSide }),
      );
      this.mountInstanced(
        `SliceThaiStallCanopy_${c + 1}`,
        canopyGeo,
        mat,
        stallCanopyBuckets[c],
        group,
        false,
        true,
      );
    }

    // Wonnapha Concrete Seawall + Coastal Granite Rock Armor
    const seawallGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
    seawallGeo.translate(0, 0.5, 0);
    const seawallMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xa8a49c, roughness: 0.92, metalness: 0.02 }),
    );
    this.mountInstanced('SliceWonnaphaSeawall', seawallGeo, seawallMat, seawallMatrices, group, false, true);

    const rockGeo = trackGeo(this.createDisplacedBoulderGeometry());
    const rockMatDark = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x707274, roughness: 0.92, metalness: 0.02 }),
    );
    const rockMatWarm = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x878176, roughness: 0.9, metalness: 0.02 }),
    );
    this.mountInstanced('SliceWonnaphaRocksDark', rockGeo, rockMatDark, rockMatricesA, group, false, true);
    this.mountInstanced('SliceWonnaphaRocksWarm', rockGeo, rockMatWarm, rockMatricesB, group, false, true);

    // Concrete Seaside Benches, Bins, Crosswalks
    const benchGeo = trackGeo(new THREE.BoxGeometry(1.75, 0.46, 0.52));
    benchGeo.translate(0, 0.23, 0);
    const benchMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xc8c3b8, roughness: 0.88 }));
    this.mountInstanced('SliceSeasideBenches', benchGeo, benchMat, benchMatrices, group, false, true);

    const binGeo = trackGeo(new THREE.CylinderGeometry(0.21, 0.19, 0.72, 10));
    binGeo.translate(0, 0.36, 0);
    const binMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x3b6e82, roughness: 0.65, metalness: 0.12 }));
    this.mountInstanced('SliceBins', binGeo, binMat, binMatrices, group, false, true);

    const crosswalkGeo = trackGeo(new THREE.PlaneGeometry(0.46, 3.2));
    crosswalkGeo.rotateX(-Math.PI / 2);
    const crosswalkMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf1f3f5,
        roughness: 0.78,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    this.mountInstanced('SliceCrosswalks', crosswalkGeo, crosswalkMat, crosswalkMatrices, group, false, true);

    // =========================================================================
    // PART 5: GROUNDED THAI / ENGLISH DIRECTIONAL ROAD & BEACH SIGNAGE
    // =========================================================================
    const poleGeo = trackGeo(new THREE.CylinderGeometry(0.045, 0.052, 1.0, 8));
    poleGeo.translate(0, 0.5, 0);
    const poleMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xc2c6ca, roughness: 0.45, metalness: 0.65 }));
    const boardSideMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xd0d4d8, roughness: 0.55, metalness: 0.4 }));

    const mountSign = (
      x: number,
      z: number,
      rotY: number,
      title: string,
      subtitle: string,
      bg: string,
      w: number,
      h: number,
      y: number,
    ): void => {
      const signGroup = new THREE.Group();
      signGroup.position.set(x, 0, z);
      signGroup.rotation.y = rotY;

      // Twin side steel legs embedded below -0.024 sidewalk/promenade up to bottom edge of sign board
      const legBaseY = -0.032;
      const legHeight = Math.max(0.5, y - h * 0.5 + 0.02 - legBaseY);
      const legOffset = w * 0.34;
      for (const sx of [-legOffset, legOffset]) {
        const leg = new THREE.Mesh(poleGeo, poleMat);
        leg.position.set(sx, legBaseY, 0);
        leg.scale.set(1, legHeight, 1);
        signGroup.add(leg);
      }

      const tex = trackTex(this.createThaiSignTexture(title, subtitle, bg, '#f4f7fa', maxAnisotropy));
      const boardGeo = trackGeo(new THREE.BoxGeometry(w, h, 0.08));
      const boardMat = trackMat(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.42, metalness: 0.08 }));
      const board = new THREE.Mesh(boardGeo, [
        boardSideMat,
        boardSideMat,
        boardSideMat,
        boardSideMat,
        boardMat,
        boardMat,
      ]);
      board.position.y = y;
      signGroup.add(board);
      group.add(signGroup);
    };

    let placedSigns = 0;

    // Sign 1: Blue Pedestrian Beach Walk welcome sign at pedestrian entry
    if (ksmSlicePts.length >= 2) {
      const s = this.samplePointAtDistance(ksmSlicePts, 10);
      if (s) {
        const hwRed = (ksmRoad?.width ?? 13.6) * 0.5;
        const avail = measurePerpDistToCoast(localCoast, s.x, s.z) - hwRed;
        const b = solveBangsaenCoastalBands(avail);
        const dLat = hwRed + b.palmMedian + b.stallEast - 1.2;
        mountSign(
          s.x + s.seaX * dLat,
          s.z + s.seaZ * dLat,
          Math.atan2(-s.ux, -s.uz),
          'ทางเดินลงหาดบางแสน',
          'PEDESTRIAN ONLY · ห้ามรถเข้า',
          '#15598a',
          2.6,
          0.95,
          2.95,
        );
        placedSigns++;

        // Sign 2: Khao Sam Muk car exit sign on the Red road
        mountSign(
          s.x - s.seaX * (hwRed + 1.6),
          s.z - s.seaZ * (hwRed + 1.6),
          Math.atan2(-s.ux, -s.uz),
          'เขาสามมุข ↑',
          'KHAO SAM MUK RD.',
          '#1f6a45',
          2.35,
          0.88,
          3.1,
        );
        placedSigns++;
      }
    }

    // Signs 3 & 4: Wonnapha Brick Paver entrance & mid-corridor speed limit
    if (wonnaphaSlicePts.length >= 2) {
      const hwWon = (wonnaphaRoad?.width ?? 9.5) * 0.5;
      const s1 = this.samplePointAtDistance(wonnaphaSlicePts, 28);
      if (s1) {
        mountSign(
          s1.x + s1.seaX * (hwWon + 1.5),
          s1.z + s1.seaZ * (hwWon + 1.5),
          Math.atan2(-s1.ux, -s1.uz),
          'หาดวอนนภา ↓',
          'WONNAPHA BEACH · บางแสนสาย 1',
          '#15598a',
          2.55,
          0.92,
          2.95,
        );
        placedSigns++;
      }
      const s2 = this.samplePointAtDistance(wonnaphaSlicePts, 175);
      if (s2) {
        mountSign(
          s2.x - s2.seaX * (hwWon + 1.7),
          s2.z - s2.seaZ * (hwWon + 1.7),
          Math.atan2(-s2.ux, -s2.uz),
          'จำกัดความเร็ว 40',
          'WONNAPHA COASTAL ROAD',
          '#a82a2a',
          1.75,
          0.95,
          2.95,
        );
        placedSigns++;
      }
    }

    const dispose = (): void => {
      frontagePass?.dispose();
      group.traverse((obj) => {
        if (obj instanceof THREE.InstancedMesh) {
          obj.dispose();
        }
      });
      for (const t of textures) t.dispose();
      for (const m of materials) m.dispose();
      for (const g of geometries) g.dispose();
      group.clear();
    };

    return {
      group,
      stats: {
        curbBlocks: curbMatrices.length,
        pedestrianBollards: pedBollardMatrices.length,
        stalls: stallCount,
        benches: benchMatrices.length,
        seawallSegments: seawallMatrices.length,
        coastalRocks: rockMatricesA.length + rockMatricesB.length,
        signs: placedSigns,
        crosswalks: crosswalkMatrices.length,
      },
      dispose,
    };
  }

  /**
   * Builds a continuous ribbon whose inner and outer offsets adapt dynamically per vertex
   * to the real perpendicular OSM distance to coastline (`solveBangsaenCoastalBands`).
   */
  private static buildAdaptiveCorridorRibbon(
    pts: readonly [number, number][],
    localCoast: readonly [number, number][],
    hwRed: number,
    rangeSelector: (bands: CoastalBandWidths) => readonly [number, number],
    y: number,
    uvTileMeters: number,
  ): THREE.BufferGeometry | null {
    if (pts.length < 2) return null;

    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    let dist = 0;

    for (let i = 0; i < pts.length; i++) {
      const curr = pts[i];
      if (i > 0) {
        dist += Math.hypot(curr[0] - pts[i - 1][0], curr[1] - pts[i - 1][1]);
      }

      let dx: number;
      let dz: number;
      if (i === 0) {
        dx = pts[1][0] - curr[0];
        dz = pts[1][1] - curr[1];
      } else if (i === pts.length - 1) {
        dx = curr[0] - pts[i - 1][0];
        dz = curr[1] - pts[i - 1][1];
      } else {
        dx = pts[i + 1][0] - pts[i - 1][0];
        dz = pts[i + 1][1] - pts[i - 1][1];
      }
      const len = Math.hypot(dx, dz) || 1;
      let seaX = -dz / len;
      let seaZ = dx / len;
      if (seaX > 0) {
        seaX = -seaX;
        seaZ = -seaZ;
      }

      const avail = measurePerpDistToCoast(localCoast, curr[0], curr[1]) - hwRed;
      const bands = solveBangsaenCoastalBands(avail);
      const [dInner, dOuter] = rangeSelector(bands);
      const rIn = hwRed + dInner;
      const rOut = hwRed + dOuter;

      const vCoord = dist / uvTileMeters;
      const uSpan = (dOuter - dInner) / uvTileMeters;

      positions.push(curr[0] + seaX * rIn, y, curr[1] + seaZ * rIn);
      normals.push(0, 1, 0);
      uvs.push(0, vCoord);

      positions.push(curr[0] + seaX * rOut, y, curr[1] + seaZ * rOut);
      normals.push(0, 1, 0);
      uvs.push(uSpan, vCoord);

      if (i > 0) {
        const v0 = (i - 1) * 2;
        const v1 = v0 + 1;
        const v2 = i * 2;
        const v3 = v2 + 1;
        indices.push(v0, v2, v1, v1, v2, v3);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeBoundingSphere();
    return geo;
  }

  /**
   * Builds a pitched Thai market tent canopy (unit X/Z footprint `[-0.5..0.5]`) with a 0.55m
   * four-slope pyramid roof and a 0.28m draped fabric valance skirt resting squarely on the 4 poles.
   */
  private static createThaiTentCanopyGeometry(): THREE.BufferGeometry {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const addTri = (
      ax: number,
      ay: number,
      az: number,
      au: number,
      av: number,
      bx: number,
      by: number,
      bz: number,
      bu: number,
      bv: number,
      cx: number,
      cy: number,
      cz: number,
      cu: number,
      cv: number,
    ): void => {
      const base = positions.length / 3;
      positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      uvs.push(au, av, bu, bv, cu, cv);
      indices.push(base, base + 1, base + 2);
    };

    const addQuad = (
      ax: number,
      ay: number,
      az: number,
      bx: number,
      by: number,
      bz: number,
      cx: number,
      cy: number,
      cz: number,
      dx: number,
      dy: number,
      dz: number,
    ): void => {
      addTri(ax, ay, az, 0, 1, bx, by, bz, 1, 1, cx, cy, cz, 1, 0);
      addTri(ax, ay, az, 0, 1, cx, cy, cz, 1, 0, dx, dy, dz, 0, 0);
    };

    const peakY = 0.56;
    const eaveY = 0.02;
    const skirtY = -0.26;
    const h = 0.5;

    // 4 pitched tent roof slopes meeting at center peak (0, peakY, 0)
    addTri(-h, eaveY, h, 0, 0, h, eaveY, h, 1, 0, 0, peakY, 0, 0.5, 1);
    addTri(h, eaveY, h, 0, 0, h, eaveY, -h, 1, 0, 0, peakY, 0, 0.5, 1);
    addTri(h, eaveY, -h, 0, 0, -h, eaveY, -h, 1, 0, 0, peakY, 0, 0.5, 1);
    addTri(-h, eaveY, -h, 0, 0, -h, eaveY, h, 1, 0, 0, peakY, 0, 0.5, 1);

    // 4 vertical draped valance skirts around the eave perimeter
    addQuad(-h, eaveY, h, h, eaveY, h, h, skirtY, h, -h, skirtY, h);
    addQuad(h, eaveY, h, h, eaveY, -h, h, skirtY, -h, h, skirtY, h);
    addQuad(h, eaveY, -h, -h, eaveY, -h, -h, skirtY, -h, h, skirtY, -h);
    addQuad(-h, eaveY, -h, -h, eaveY, h, -h, skirtY, h, -h, skirtY, -h);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }

  private static createDisplacedBoulderGeometry(): THREE.BufferGeometry {
    const geo = new THREE.IcosahedronGeometry(1, 2);
    const pos = geo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const n =
        0.86 +
        Math.sin(vx * 3.1 + vy * 2.1) * 0.1 +
        Math.cos(vz * 3.5 - vx * 1.7) * 0.08;
      pos.setXYZ(i, vx * n, vy * n, vz * n);
    }
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }

  private static sampleAlong(
    pts: readonly [number, number][],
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
  ): void {
    let accum = startOffset;
    let totalDist = 0;
    let idx = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.2) continue;

      const ux = dx / segLen;
      const uz = dz / segLen;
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
    mesh.frustumCulled = true;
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

  private static hash2D(x: number, y: number): number {
    const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
    return v - Math.floor(v);
  }

  private static createPedestrianTileTexture(
    baseHex: string,
    accentHex: string,
    maxAnisotropy: number,
  ): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = baseHex;
      ctx.fillRect(0, 0, 256, 256);
      ctx.fillStyle = accentHex;
      for (let y = 0; y < 256; y += 64) {
        for (let x = 0; x < 256; x += 64) {
          if (((x + y) / 64) % 2 === 0) {
            ctx.globalAlpha = 0.25;
            ctx.fillRect(x, y, 64, 64);
          }
        }
      }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(55, 50, 45, 0.22)';
      ctx.lineWidth = 2;
      for (let i = 0; i <= 256; i += 32) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i, 256);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, i);
        ctx.lineTo(256, i);
        ctx.stroke();
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, maxAnisotropy);
    return tex;
  }

  private static createBollardStripeTexture(maxAnisotropy: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#f2f4f6';
      ctx.fillRect(0, 0, 64, 128);
      ctx.fillStyle = '#eab628';
      ctx.fillRect(0, 14, 64, 24);
      ctx.fillRect(0, 56, 64, 22);
      ctx.fillStyle = '#2c3036';
      ctx.fillRect(0, 112, 64, 16);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, maxAnisotropy);
    return tex;
  }

  private static createStallCounterTexture(maxAnisotropy: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      // Stainless steel tabletop + warm wooden Thai street-cart apron
      ctx.fillStyle = '#c8cfd4';
      ctx.fillRect(0, 0, 256, 26);
      ctx.fillStyle = '#8b5e3c';
      ctx.fillRect(0, 26, 256, 102);
      // Warm Thai vinyl menu apron band on front
      ctx.fillStyle = '#f5eedc';
      ctx.fillRect(14, 40, 228, 62);
      ctx.fillStyle = '#c2463a';
      ctx.fillRect(24, 52, 92, 14);
      ctx.fillStyle = '#1866a3';
      ctx.fillRect(130, 52, 96, 14);
      ctx.fillStyle = '#3b3733';
      ctx.fillRect(24, 74, 180, 12);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, maxAnisotropy);
    return tex;
  }

  private static createCurbTexture(maxAnisotropy: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 32;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      // 8 alternating stripes across 3.92 m curb block (~0.49 m/stripe, real Thai roadside curb cadence)
      const stripes = 8;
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
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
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
      ctx.font = '700 44px "Sarabun", "Tahoma", "Segoe UI", sans-serif';
      ctx.fillText(title, canvas.width * 0.5, 76);

      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.font = '700 24px "Segoe UI", "Helvetica Neue", Arial, sans-serif';
      ctx.fillText(subtitle, canvas.width * 0.5, 134);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, maxAnisotropy);
    return tex;
  }
}
