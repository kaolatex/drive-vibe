import * as THREE from 'three';
import type { OsmRoad } from './OsmMapBuilder';

export interface BuiltFrontagePass {
  group: THREE.Group;
  stats: {
    parkingBays: number;
    motoBays: number;
    frontageProps: number;
    planterIslands: number;
    seasideDecks: number;
  };
  dispose: () => void;
}

const WONNAPHA_ROAD_ID = 154652978;
const SLICE_LENGTH_METERS = 525;

/**
 * Bangsaen Ground & Street Frontage Pass:
 * Replaces raw unfinished green ground around Bangsaen Roundabout with authentic,
 * functional paved surfaces and street frontage details — keeping green ONLY inside
 * framed garden/palm planter beds and palm belts:
 *
 * 1. Block W (Roundabout-to-Beach Pedestrian Plaza): Continuous brick/concrete plaza
 *    connecting the roundabout sidewalk seamlessly into the 6.0 m Blue pedestrian beach walk
 *    (zero unfinished green wedge, framed coconut palm garden island beside Khao Sam Muk ramp).
 * 2. Block S (South Roundabout Storefront Parking Lot): Full paved commercial parking plaza
 *    absorbing the `154464425` service lane as a real west driveway + east driveway to `935172823`,
 *    with painted car bays, motorcycle bays, yellow no-parking roundabout hatch, wheel stops,
 *    raised shopfront walkway, curbs, planters, and Thai shopfront signs.
 * 3. Block E (East Roundabout / BUU South Storefront Parking & Apron): Connects shophouses
 *    cleanly to `935172823` and `472743062` with car/motorbike bays & shopfront walkways.
 * 4. Block N (North-East Storefront Parking Lot): Replaces the empty green triangle north of
 *    the roundabout with a drivable storefront parking lot connected via two open driveways to
 *    `36817678`/`694840183` and `154463462`, plus provisional concrete staging where shop
 *    footprints are not yet confirmed.
 * 5. Wonnapha Street Frontage & Seaside Seating: Continuous concrete shopfront apron on the
 *    inland East side (zero grass gap before shops) + widened concrete seaside seating lookout
 *    decks on the West promenade facing the granite rocks and ocean.
 */
export class BangsaenFrontageBuilder {
  public static build(
    roads: readonly OsmRoad[],
    roundabout: { x: number; z: number } | null,
    maxAnisotropy = 8,
  ): BuiltFrontagePass | null {
    if (!roundabout) return null;

    const group = new THREE.Group();
    group.name = 'BangsaenGroundFrontagePass';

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

    // Shared PBR-tuned surface materials (cleanly layered below road y = -0.002..-0.014, above land -0.10)
    const concreteParkingTex = trackTex(this.createConcreteApronTexture('#8f9397', '#7f8387', maxAnisotropy));
    const concreteParkingMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: concreteParkingTex,
        roughness: 0.9,
        metalness: 0.02,
      }),
    );

    const pedestrianBrickTex = trackTex(this.createCoastalBrickPlazaTexture(maxAnisotropy));
    const pedestrianBrickMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: pedestrianBrickTex,
        roughness: 0.88,
        metalness: 0.02,
      }),
    );

    const walkPathTex = trackTex(this.createConcreteApronTexture('#cdc7bc', '#beb8ac', maxAnisotropy));
    const walkPathMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: walkPathTex,
        roughness: 0.86,
        metalness: 0.02,
      }),
    );

    const shopApronTex = trackTex(this.createConcreteApronTexture('#b3b0a8', '#a3a098', maxAnisotropy));
    const shopApronMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: shopApronTex,
        roughness: 0.89,
        metalness: 0.02,
      }),
    );

    // =========================================================================
    // 1. BLOCK W: ROUNDABOUT-TO-BEACH PEDESTRIAN PLAZA (replaces big green wedge)
    // =========================================================================
    const blockWPoly: readonly [number, number][] = [
      [108.0, -74.0], // Roundabout west sidewalk
      [93.5, -108.5], // Khao Sam Muk ramp north vertex
      [56.0, -116.0], // Overlaps cleanly into south edge of SliceBluePedestrianPlaza
      [44.0, -74.0], // Meets Bangsaen beach sand cleanly
      [70.8, -54.0], // Wonnapha beachfront corner junction
      [87.3, -65.4], // Asphalt-to-paver red-line transition
    ];
    const blockWGeo = this.createPolygonMeshGeo(blockWPoly, -0.023, 4.5);
    if (blockWGeo) {
      trackGeo(blockWGeo);
      const mesh = new THREE.Mesh(blockWGeo, pedestrianBrickMat);
      mesh.receiveShadow = true;
      mesh.name = 'Frontage_BlockW_RoundaboutToBeachPlaza';
      group.add(mesh);
    }

    // Smooth light pedestrian connector lane guiding walkers from roundabout directly into the 6.0m Blue walk
    const beachLinkPts: readonly [number, number][] = [
      [101.5, -73.5],
      [87.0, -82.0],
      [74.0, -90.5],
      [64.5, -101.0],
    ];
    const beachLinkGeo = this.createRibbonGeo(beachLinkPts, 3.0, -0.018, 3.0);
    if (beachLinkGeo) {
      trackGeo(beachLinkGeo);
      const mesh = new THREE.Mesh(beachLinkGeo, walkPathMat);
      mesh.receiveShadow = true;
      mesh.name = 'Frontage_BlockW_WalkLinkLane';
      group.add(mesh);
    }

    // =========================================================================
    // 2. BLOCK S: SOUTH ROUNDABOUT MAIN STOREFRONT PARKING & COMMERCIAL PLAZA
    //    (Real Bangsaen Street View lot absorbing `154464425` as west driveway!)
    // =========================================================================
    const blockSPoly: readonly [number, number][] = [
      [71.5, -54.0],
      [106.5, -72.0],
      [130.0, -47.0],
      [150.5, -62.5],
      [171.0, -27.0],
      [165.0, +24.0],
      [136.0, +42.0],
      [92.0, -23.0],
    ];
    const blockSGeo = this.createPolygonMeshGeo(blockSPoly, -0.025, 6.0);
    if (blockSGeo) {
      trackGeo(blockSGeo);
      const mesh = new THREE.Mesh(blockSGeo, concreteParkingMat);
      mesh.receiveShadow = true;
      mesh.name = 'Frontage_BlockS_SouthParkingPlaza';
      group.add(mesh);
    }

    // =========================================================================
    // 3. BLOCK E: EAST ROUNDABOUT / BUU SOUTH STOREFRONT PARKING & APRON
    // =========================================================================
    const blockEPoly: readonly [number, number][] = [
      [149.5, -73.0],
      [252.0, -128.0],
      [246.0, -32.0],
      [203.5, -47.0],
      [169.5, -27.2],
      [149.5, -61.5],
    ];
    const blockEGeo = this.createPolygonMeshGeo(blockEPoly, -0.026, 6.0);
    if (blockEGeo) {
      trackGeo(blockEGeo);
      const mesh = new THREE.Mesh(blockEGeo, concreteParkingMat);
      mesh.receiveShadow = true;
      mesh.name = 'Frontage_BlockE_EastParkingApron';
      group.add(mesh);
    }

    // =========================================================================
    // 4. BLOCK N: NORTH-EAST STOREFRONT PARKING LOT (replaces huge green triangle)
    // =========================================================================
    const blockNPoly: readonly [number, number][] = [
      [93.2, -108.2],
      [120.4, -89.3],
      [145.9, -82.5],
      [254.0, -141.0],
      [214.0, -206.0],
      [131.2, -183.6],
      [101.9, -152.5],
      [56.0, -156.0],
    ];
    const blockNGeo = this.createPolygonMeshGeo(blockNPoly, -0.026, 6.0);
    if (blockNGeo) {
      trackGeo(blockNGeo);
      const mesh = new THREE.Mesh(blockNGeo, concreteParkingMat);
      mesh.receiveShadow = true;
      mesh.name = 'Frontage_BlockN_NorthEastParkingPlaza';
      group.add(mesh);
    }

    // =========================================================================
    // 5. WONNAPHA INLAND SHOPFRONT APRON (eliminates grass strip before shops)
    // =========================================================================
    const wonnaphaRoad = roads.find((r) => r.id === WONNAPHA_ROAD_ID);
    const wonnaphaPts =
      wonnaphaRoad && wonnaphaRoad.points.length >= 2
        ? this.clipPolylineByDistance(
            wonnaphaRoad.points[0][1] <= wonnaphaRoad.points[wonnaphaRoad.points.length - 1][1]
              ? wonnaphaRoad.points
              : wonnaphaRoad.points.slice().reverse(),
            SLICE_LENGTH_METERS,
          )
        : [];

    const seasideDeckMatrices: THREE.Matrix4[] = [];
    const planterMatrices: THREE.Matrix4[] = [];
    const planterGrassMatrices: THREE.Matrix4[] = [];
    const curbBlockMatrices: THREE.Matrix4[] = [];
    const wheelStopMatrices: THREE.Matrix4[] = [];
    const whiteBayLineMatrices: THREE.Matrix4[] = [];
    const yellowBayLineMatrices: THREE.Matrix4[] = [];
    const shopSignMatrices: THREE.Matrix4[] = [];
    const streetTableMatrices: THREE.Matrix4[] = [];
    const pottedPlantMatrices: THREE.Matrix4[] = [];
    const bollardMatrices: THREE.Matrix4[] = [];
    const lampPoleMatrices: THREE.Matrix4[] = [];
    const lampHeadMatrices: THREE.Matrix4[] = [];

    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const yAxis = new THREE.Vector3(0, 1, 0);

    const pushBox = (
      list: THREE.Matrix4[],
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      yaw: number,
    ): void => {
      pos.set(x, y, z);
      quat.setFromAxisAngle(yAxis, yaw);
      scale.set(w, h, d);
      list.push(new THREE.Matrix4().compose(pos, quat, scale));
    };

    if (wonnaphaPts.length >= 2) {
      const halfRoadW = Math.max((wonnaphaRoad?.width ?? 9.5) * 0.5, 5.5);
      // Continuous 16m concrete shopfront apron on inland East side of Wonnapha road
      const inlandApronGeo = this.createOffsetRibbonGeo(
        wonnaphaPts,
        halfRoadW + 1.5,
        halfRoadW + 19.0,
        1, // inland East (+X)
        -0.024,
        5.0,
      );
      if (inlandApronGeo) {
        trackGeo(inlandApronGeo);
        const mesh = new THREE.Mesh(inlandApronGeo, shopApronMat);
        mesh.receiveShadow = true;
        mesh.name = 'Frontage_WonnaphaInlandShopApron';
        group.add(mesh);
      }

      // Wonnapha Seaside Sitting Lookout Decks (every 52 m starting at dist 44 m) + shopfront props
      this.sampleAlong(wonnaphaPts, 26.0, 44.0, (x, z, ux, uz, seaX, seaZ, _dist, idx) => {
        const roadYaw = Math.atan2(ux, uz);
        const faceSeaYaw = Math.atan2(seaX, seaZ);

        // Seaward concrete lookout seating bay (widens promenade smoothly over inner seawall edge)
        if (idx % 2 === 0) {
          const dx = x + seaX * (halfRoadW + 2.55);
          const dz = z + seaZ * (halfRoadW + 2.55);
          pushBox(seasideDeckMatrices, dx, -0.015, dz, 3.2, 0.08, 7.6, roadYaw);
          // Potted coastal planter flanking each seaside sitting bay
          pushBox(
            pottedPlantMatrices,
            dx + ux * 3.1,
            0.02,
            dz + uz * 3.1,
            0.85,
            0.65,
            0.85,
            roadYaw,
          );
          pushBox(
            pottedPlantMatrices,
            dx - ux * 3.1,
            0.02,
            dz - uz * 3.1,
            0.85,
            0.65,
            0.85,
            roadYaw,
          );
        }

        // Inland shopfront sidewalk props (signboards, planters, small cafe tables — well clear of road!)
        const inX = -seaX;
        const inZ = -seaZ;
        const sx = x + inX * (halfRoadW + 2.65);
        const sz = z + inZ * (halfRoadW + 2.65);
        if (idx % 2 === 0) {
          pushBox(shopSignMatrices, sx, 0, sz, 0.72, 1.35, 0.14, faceSeaYaw);
        } else {
          pushBox(pottedPlantMatrices, sx, 0, sz, 0.78, 0.58, 0.78, roadYaw);
        }
        if (idx % 3 === 1) {
          pushBox(
            streetTableMatrices,
            x + inX * (halfRoadW + 3.45),
            0,
            z + inZ * (halfRoadW + 3.45),
            1.1,
            0.74,
            0.78,
            faceSeaYaw,
          );
        }
      });
    }

    // =========================================================================
    // 6. PAINTED CAR BAYS, MOTORCYCLE BAYS, WHEEL STOPS & WALKWAYS IN PARKING LOTS
    // =========================================================================
    let parkingBayCount = 0;
    let motoBayCount = 0;

    const addCarBayRow = (
      cx: number,
      cz: number,
      yaw: number,
      count: number,
      bayWidth = 2.65,
      bayDepth = 5.1,
    ): void => {
      const cos = Math.cos(yaw);
      const sin = Math.sin(yaw);
      const totalW = count * bayWidth;
      const startLocalX = -totalW * 0.5;

      // Divider stripes + concrete wheel stops
      for (let i = 0; i <= count; i++) {
        const lx = startLocalX + i * bayWidth;
        const wx = cx + lx * cos;
        const wz = cz - lx * sin;
        pushBox(whiteBayLineMatrices, wx, -0.015, wz, 0.13, 0.008, bayDepth, yaw);

        if (i < count) {
          const midX = lx + bayWidth * 0.5;
          const stopZ = -bayDepth * 0.36;
          const sx = cx + midX * cos + stopZ * sin;
          const sz = cz - midX * sin + stopZ * cos;
          pushBox(wheelStopMatrices, sx, 0, sz, 1.85, 0.13, 0.18, yaw);
          parkingBayCount++;
        }
      }
      // Back header bar
      const backZ = -bayDepth * 0.5;
      pushBox(
        whiteBayLineMatrices,
        cx + backZ * sin,
        -0.015,
        cz + backZ * cos,
        totalW + 0.13,
        0.008,
        0.14,
        yaw,
      );
    };

    const addMotoBayRow = (
      cx: number,
      cz: number,
      yaw: number,
      count: number,
      bayWidth = 1.15,
      bayDepth = 2.35,
    ): void => {
      const cos = Math.cos(yaw);
      const sin = Math.sin(yaw);
      const totalW = count * bayWidth;
      const startLocalX = -totalW * 0.5;
      for (let i = 0; i <= count; i++) {
        const lx = startLocalX + i * bayWidth;
        const wx = cx + lx * cos;
        const wz = cz - lx * sin;
        pushBox(yellowBayLineMatrices, wx, -0.014, wz, 0.1, 0.008, bayDepth, yaw);
        if (i < count) motoBayCount++;
      }
      const backZ = -bayDepth * 0.5;
      pushBox(
        yellowBayLineMatrices,
        cx + backZ * sin,
        -0.014,
        cz + backZ * cos,
        totalW + 0.1,
        0.008,
        0.12,
        yaw,
      );
    };

    // --- Block S (South Roundabout Parking Lot — angled cleanly to match real Street View) ---
    // Wide 9m central driving aisle runs cleanly from `154464425` [109,-35.4] -> [156,-44] onto `935172823`!
    const southYaw = -0.52;
    // North row of car bays facing South into the driving aisle (strictly south of roundabout curb!)
    addCarBayRow(124.5, -39.5, southYaw, 8, 2.65, 5.0);
    // South row of car bays facing North into the driving aisle (in front of south shophouses)
    addCarBayRow(132.0, -21.5, southYaw + Math.PI, 8, 2.65, 5.0);
    // Dedicated Motorcycle parking zone on the east side of Block S (near shopfront walkway)
    addMotoBayRow(146.5, -28.0, southYaw + Math.PI, 8, 1.15, 2.3);
    // Yellow no-parking caution bars along roundabout south curb edge (matching Street View)
    for (let k = 0; k < 7; k++) {
      pushBox(yellowBayLineMatrices, 114 + k * 4.5, -0.014, -47.2 - (k % 2) * 0.4, 2.8, 0.008, 0.16, 0.55);
    }
    // Raised concrete storefront walkway along south edge of Block S + curb + shopfront props
    const southWalkGeo = trackGeo(new THREE.BoxGeometry(36, 0.12, 3.2));
    southWalkGeo.translate(0, 0.04, 0);
    const southWalkMesh = new THREE.Mesh(southWalkGeo, walkPathMat);
    southWalkMesh.position.set(136.5, 0, -13.5);
    southWalkMesh.rotation.y = southYaw;
    southWalkMesh.receiveShadow = true;
    group.add(southWalkMesh);

    for (let i = -3; i <= 3; i++) {
      const lx = i * 4.8;
      const cosS = Math.cos(southYaw);
      const sinS = Math.sin(southYaw);
      const wx = 136.5 + lx * cosS;
      const wz = -13.5 - lx * sinS;
      if (i % 2 === 0) {
        pushBox(shopSignMatrices, wx, 0.1, wz, 0.78, 1.4, 0.15, southYaw);
      } else {
        pushBox(pottedPlantMatrices, wx, 0.1, wz, 0.82, 0.62, 0.82, southYaw);
      }
    }

    // --- Block E (East Roundabout Storefront Parking Lot — entry off `935172823` & `472743062`) ---
    const eastYaw = 0.48;
    addCarBayRow(180.0, -61.0, eastYaw, 7, 2.65, 5.0);
    addMotoBayRow(196.0, -52.5, eastYaw, 7, 1.15, 2.3);
    // Concrete curb along south edge of Block E (leaving wide open driveway at west side `x=162..172`!)
    pushBox(curbBlockMatrices, 188.0, 0.04, -44.0, 18.0, 0.14, 0.28, eastYaw);
    pushBox(shopSignMatrices, 191.5, 0, -45.5, 0.78, 1.45, 0.15, eastYaw);
    pushBox(pottedPlantMatrices, 183.0, 0, -49.5, 0.85, 0.65, 0.85, eastYaw);
    pushBox(streetTableMatrices, 195.0, 0, -46.5, 1.15, 0.74, 0.8, eastYaw);

    // --- Block N (North-East Storefront Parking Lot — 2 open driveways: Khao Sam Muk & BUU) ---
    // Aligned parallel to BUU north approach (`154463462`, angle ~0.49 rad)
    const northYaw = 0.49;
    // Two generous rows of storefront car bays with an 11m wide drivable aisle between them!
    addCarBayRow(142.0, -118.0, northYaw, 9, 2.65, 5.0);
    addCarBayRow(152.5, -138.0, northYaw + Math.PI, 9, 2.65, 5.0);
    // Dedicated Motorcycle bay row near the NW shopfront corner
    addMotoBayRow(119.5, -135.5, northYaw + Math.PI, 8, 1.15, 2.3);
    // Raised concrete storefront walkway & curb along the northern shophouse edge (`1288218336`/`964170540`)
    const northWalkGeo = trackGeo(new THREE.BoxGeometry(44, 0.12, 3.0));
    northWalkGeo.translate(0, 0.04, 0);
    const northWalkMesh = new THREE.Mesh(northWalkGeo, walkPathMat);
    northWalkMesh.position.set(148.0, 0, -148.5);
    northWalkMesh.rotation.y = northYaw;
    northWalkMesh.receiveShadow = true;
    group.add(northWalkMesh);

    for (let i = -3; i <= 3; i++) {
      const lx = i * 5.8;
      const cosN = Math.cos(northYaw);
      const sinN = Math.sin(northYaw);
      const wx = 148.0 + lx * cosN;
      const wz = -148.5 - lx * sinN;
      if (i % 2 === 0) {
        pushBox(shopSignMatrices, wx, 0.1, wz, 0.8, 1.45, 0.15, northYaw);
      } else {
        pushBox(pottedPlantMatrices, wx, 0.1, wz, 0.85, 0.65, 0.85, northYaw);
      }
      if (i === -1 || i === 2) {
        pushBox(streetTableMatrices, wx + 1.2 * sinN, 0.1, wz + 1.2 * cosN, 1.1, 0.74, 0.8, northYaw);
      }
    }

    // Perimeter concrete curbs around Block N parking lot (explicitly leaving 9m open driveway gaps!)
    pushBox(curbBlockMatrices, 134.0, 0.04, -104.5, 16.0, 0.14, 0.28, northYaw);
    pushBox(curbBlockMatrices, 198.0, 0.04, -134.0, 18.0, 0.14, 0.28, northYaw);

    // =========================================================================
    // 7. FRAMED CURBED GREEN GARDEN / PALM PLANTER ISLANDS (green ONLY where intentional!)
    // =========================================================================
    const addPlanterIsland = (
      x: number,
      z: number,
      w: number,
      d: number,
      yaw: number,
    ): void => {
      // Concrete curb frame
      pushBox(planterMatrices, x, -0.01, z, w, 0.24, d, yaw);
      // Lush manicured coastal garden grass strictly INSIDE the concrete frame
      pushBox(planterGrassMatrices, x, 0.18, z, Math.max(0.6, w - 0.55), 0.08, Math.max(0.6, d - 0.55), yaw);
    };

    // Island 1 (Block W): Framed coastal palm garden bed between Khao Sam Muk ramp & pedestrian walk link
    addPlanterIsland(89.5, -94.0, 7.6, 13.5, 0.68);
    // Island 2 (Block W): Small triangular-corner sea-breeze garden beside Wonnapha corner
    addPlanterIsland(64.0, -68.0, 6.2, 6.8, 0.58);
    // Island 3 (Block S): Framed planter separating South parking lot from Wonnapha corner
    addPlanterIsland(101.0, -56.0, 5.2, 7.5, -0.52);
    // Island 4 (Block N): Framed corner garden bed beside the NW roundabout curve (outside driveway!)
    addPlanterIsland(121.0, -102.0, 7.2, 5.5, 0.49);
    // Island 5 (Block E): Framed corner planter near BUU approach
    addPlanterIsland(164.0, -72.0, 5.6, 4.8, 0.48);

    // Decorative pedestrian safety bollards strictly along the Khao Sam Muk ramp curb (clear of walk mouth!)
    for (let k = 0; k < 6; k++) {
      const t = k / 5;
      const bx = THREE.MathUtils.lerp(98.0, 89.8, t);
      const bz = THREE.MathUtils.lerp(-81.5, -101.5, t);
      pushBox(bollardMatrices, bx, 0, bz, 0.16, 0.78, 0.16, 0);
    }

    // Storefront parking-lot & plaza light poles (grounded at y = 0, outside every driving aisle & turn)
    const plazaLampCoords: readonly [number, number][] = [
      [114.5, -39.5], // Block S west aisle edge
      [142.5, -24.5], // Block S east shopfront edge
      [172.0, -54.5], // Block E storefront lot
      [194.5, -49.5], // Block E east bays
      [126.0, -121.0], // Block N west aisle edge
      [158.0, -135.0], // Block N east aisle edge
      [79.5, -83.0], // Block W roundabout-to-beach pedestrian plaza
      [68.5, -75.0], // Block W seaward pedestrian edge
    ];
    for (const [lx, lz] of plazaLampCoords) {
      pushBox(lampPoleMatrices, lx, 0, lz, 0.14, 5.4, 0.14, 0);
      pushBox(lampHeadMatrices, lx, 5.35, lz, 0.56, 0.16, 0.28, 0.45);
    }

    // =========================================================================
    // 8. MOUNT ALL SHARED INSTANCED MESHES (Low Draw Calls for iPad Safari!)
    // =========================================================================
    const unitBox = trackGeo(new THREE.BoxGeometry(1, 1, 1));
    unitBox.translate(0, 0.5, 0);

    const mountInst = (
      name: string,
      mat: THREE.Material,
      matrices: THREE.Matrix4[],
      castShadow = false,
    ): void => {
      if (matrices.length === 0) return;
      const mesh = new THREE.InstancedMesh(unitBox, mat, matrices.length);
      mesh.name = name;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      mesh.frustumCulled = true;
      for (let i = 0; i < matrices.length; i++) {
        mesh.setMatrixAt(i, matrices[i]);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
    };

    const whitePaintMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf0f2f4,
        roughness: 0.76,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    const yellowPaintMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6b933,
        roughness: 0.74,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    const concreteCurbMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xc8c5be, roughness: 0.86 }),
    );
    const wheelStopMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xd8d5ce, roughness: 0.84 }),
    );
    const planterGrassMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x5c804c, roughness: 0.94 }),
    );
    const pottedPlantMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x4c7a42, roughness: 0.9 }),
    );
    const shopSignTex = trackTex(this.createShopSignboardTexture(maxAnisotropy));
    const shopSignMat = trackMat(
      new THREE.MeshStandardMaterial({ map: shopSignTex, roughness: 0.45, metalness: 0.12 }),
    );
    const streetTableMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x9b7250, roughness: 0.78 }),
    );
    const bollardMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xd9dde0, roughness: 0.5, metalness: 0.35 }),
    );
    const lampPoleMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x3b4046, roughness: 0.55, metalness: 0.65 }),
    );
    const lampHeadMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfff3dc,
        emissive: 0xffd594,
        emissiveIntensity: 0.7,
        roughness: 0.3,
      }),
    );

    mountInst('Frontage_WhiteParkingLines', whitePaintMat, whiteBayLineMatrices);
    mountInst('Frontage_YellowMotoLines', yellowPaintMat, yellowBayLineMatrices);
    mountInst('Frontage_ParkingWheelStops', wheelStopMat, wheelStopMatrices);
    mountInst('Frontage_ConcreteCurbs', concreteCurbMat, curbBlockMatrices);
    mountInst('Frontage_PlanterFrames', concreteCurbMat, planterMatrices);
    mountInst('Frontage_PlanterGardenGrass', planterGrassMat, planterGrassMatrices);
    mountInst('Frontage_SeasideLookoutDecks', walkPathMat, seasideDeckMatrices);
    mountInst('Frontage_ShopSignboards', shopSignMat, shopSignMatrices);
    mountInst('Frontage_ShopPottedPlants', pottedPlantMat, pottedPlantMatrices);
    mountInst('Frontage_ShopTables', streetTableMat, streetTableMatrices);
    mountInst('Frontage_WalkwayBollards', bollardMat, bollardMatrices);
    mountInst('Frontage_ParkingLampPoles', lampPoleMat, lampPoleMatrices);
    mountInst('Frontage_ParkingLampHeads', lampHeadMat, lampHeadMatrices);

    const dispose = (): void => {
      for (const t of textures) t.dispose();
      for (const m of materials) m.dispose();
      for (const g of geometries) g.dispose();
      group.clear();
    };

    return {
      group,
      stats: {
        parkingBays: parkingBayCount,
        motoBays: motoBayCount,
        frontageProps:
          shopSignMatrices.length +
          pottedPlantMatrices.length +
          streetTableMatrices.length +
          bollardMatrices.length,
        planterIslands: planterMatrices.length,
        seasideDecks: seasideDeckMatrices.length,
      },
      dispose,
    };
  }

  /** Builds a flat horizontal polygon mesh with world-space metric UVs. */
  private static createPolygonMeshGeo(
    points: readonly [number, number][],
    y: number,
    uvTileMeters: number,
  ): THREE.BufferGeometry | null {
    if (points.length < 3) return null;
    const shape = new THREE.Shape();
    shape.moveTo(points[0][0], -points[0][1]);
    for (let i = 1; i < points.length; i++) {
      shape.lineTo(points[i][0], -points[i][1]);
    }
    shape.closePath();

    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(-Math.PI / 2);

    const posAttr = geo.getAttribute('position');
    const uvAttr = geo.getAttribute('uv');
    const inv = 1 / Math.max(uvTileMeters, 0.5);
    for (let i = 0; i < posAttr.count; i++) {
      const px = posAttr.getX(i);
      const pz = posAttr.getZ(i);
      posAttr.setY(i, y);
      uvAttr.setXY(i, px * inv, pz * inv);
    }
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }

  private static createRibbonGeo(
    pts: readonly [number, number][],
    halfWidth: number,
    y: number,
    uvTileMeters: number,
  ): THREE.BufferGeometry | null {
    if (pts.length < 2) return null;
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    let dist = 0;
    const uSpan = (halfWidth * 2) / uvTileMeters;

    for (let i = 0; i < pts.length; i++) {
      const c = pts[i];
      if (i > 0) dist += Math.hypot(c[0] - pts[i - 1][0], c[1] - pts[i - 1][1]);
      let dx: number;
      let dz: number;
      if (i === 0) {
        dx = pts[1][0] - c[0];
        dz = pts[1][1] - c[1];
      } else if (i === pts.length - 1) {
        dx = c[0] - pts[i - 1][0];
        dz = c[1] - pts[i - 1][1];
      } else {
        dx = pts[i + 1][0] - pts[i - 1][0];
        dz = pts[i + 1][1] - pts[i - 1][1];
      }
      const len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len;
      const nz = dx / len;
      const v = dist / uvTileMeters;

      positions.push(c[0] - nx * halfWidth, y, c[1] - nz * halfWidth);
      normals.push(0, 1, 0);
      uvs.push(0, v);

      positions.push(c[0] + nx * halfWidth, y, c[1] + nz * halfWidth);
      normals.push(0, 1, 0);
      uvs.push(uSpan, v);

      if (i > 0) {
        const v0 = (i - 1) * 2;
        indices.push(v0, v0 + 1, v0 + 2, v0 + 1, v0 + 3, v0 + 2);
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

  private static createOffsetRibbonGeo(
    pts: readonly [number, number][],
    dInner: number,
    dOuter: number,
    eastSign: 1 | -1,
    y: number,
    uvTileMeters: number,
  ): THREE.BufferGeometry | null {
    if (pts.length < 2) return null;
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    let dist = 0;
    const uSpan = (dOuter - dInner) / uvTileMeters;

    for (let i = 0; i < pts.length; i++) {
      const c = pts[i];
      if (i > 0) dist += Math.hypot(c[0] - pts[i - 1][0], c[1] - pts[i - 1][1]);
      let dx: number;
      let dz: number;
      if (i === 0) {
        dx = pts[1][0] - c[0];
        dz = pts[1][1] - c[1];
      } else if (i === pts.length - 1) {
        dx = c[0] - pts[i - 1][0];
        dz = c[1] - pts[i - 1][1];
      } else {
        dx = pts[i + 1][0] - pts[i - 1][0];
        dz = pts[i + 1][1] - pts[i - 1][1];
      }
      const len = Math.hypot(dx, dz) || 1;
      let nx = -dz / len;
      let nz = dx / len;
      if ((eastSign > 0 && nx < 0) || (eastSign < 0 && nx > 0)) {
        nx = -nx;
        nz = -nz;
      }
      const v = dist / uvTileMeters;

      positions.push(c[0] + nx * dInner, y, c[1] + nz * dInner);
      normals.push(0, 1, 0);
      uvs.push(0, v);

      positions.push(c[0] + nx * dOuter, y, c[1] + nz * dOuter);
      normals.push(0, 1, 0);
      uvs.push(uSpan, v);

      if (i > 0) {
        const v0 = (i - 1) * 2;
        indices.push(v0, v0 + 2, v0 + 1, v0 + 1, v0 + 2, v0 + 3);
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
        const t = seg > 0 ? (maxDist - accum) / seg : 0;
        out.push([prev[0] + (curr[0] - prev[0]) * t, prev[1] + (curr[1] - prev[1]) * t]);
        break;
      }
      out.push([curr[0], curr[1]]);
      accum += seg;
    }
    return out;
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

  private static createConcreteApronTexture(
    baseHex: string,
    grainHex: string,
    maxAnisotropy: number,
  ): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = baseHex;
      ctx.fillRect(0, 0, 256, 256);
      // Subtle concrete aggregate speckle + expansion joints
      ctx.fillStyle = grainHex;
      for (let i = 0; i < 650; i++) {
        const x = ((i * 73) % 251);
        const y = ((i * 139) % 253);
        ctx.globalAlpha = 0.22;
        ctx.fillRect(x, y, 2, 2);
      }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(42, 44, 48, 0.16)';
      ctx.lineWidth = 2;
      ctx.strokeRect(1, 1, 254, 254);
      ctx.beginPath();
      ctx.moveTo(128, 0);
      ctx.lineTo(128, 256);
      ctx.moveTo(0, 128);
      ctx.lineTo(256, 128);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, maxAnisotropy);
    return tex;
  }

  private static createCoastalBrickPlazaTexture(maxAnisotropy: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#aba397';
      ctx.fillRect(0, 0, 256, 256);
      const rows = 8;
      const cols = 4;
      const h = 256 / rows;
      const w = 256 / cols;
      for (let r = 0; r < rows; r++) {
        const offset = (r % 2) * (w * 0.5);
        for (let c = -1; c <= cols; c++) {
          const tint = (r * 3 + c * 5) % 3;
          ctx.fillStyle = tint === 0 ? '#b6aea2' : tint === 1 ? '#a3998d' : '#9c8a7e';
          ctx.fillRect(c * w + offset + 2, r * h + 2, w - 4, h - 4);
        }
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, maxAnisotropy);
    return tex;
  }

  private static createShopSignboardTexture(maxAnisotropy: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 192;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#25313d';
      ctx.fillRect(0, 0, 128, 192);
      ctx.fillStyle = '#f4f0e6';
      ctx.fillRect(8, 10, 112, 134);
      ctx.fillStyle = '#1866a3';
      ctx.fillRect(14, 18, 100, 32);
      ctx.fillStyle = '#c84b3b';
      ctx.fillRect(14, 60, 100, 18);
      ctx.fillStyle = '#333840';
      ctx.fillRect(18, 88, 92, 10);
      ctx.fillRect(18, 106, 72, 10);
      ctx.fillRect(18, 124, 84, 10);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, maxAnisotropy);
    return tex;
  }
}
