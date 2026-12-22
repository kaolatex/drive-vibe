import * as THREE from 'three';
import {
  createSunCycleState,
  evaluateSunCycle,
  getPresetCyclePhase,
  type LightingPreset,
} from '../../core/LightingPresets';
import type { OsmMapData } from '../../world/OsmMapBuilder';
import { createAlpineMaterialBundle, type AlpineMaterialBundle } from './AlpineMaterials';
import { buildAlpineValleyLayout, type BuiltValleyLayout } from './AlpineValleyLayout';
import { buildAlpineWorldProps, type BuiltAlpineProps } from './AlpineWorldProps';
import { createAlpineCloudDome, type BuiltCloudDome } from './CloudDome';
import { clamp01, lerp } from './noise';
import {
  ALPINE_VALLEY_CONFIG,
  type AlpineLobbyPoses,
  type DrivingSurfaceKind,
  type GroundSample,
} from './types';

export type { AlpineLobbyPoses, DrivingSurfaceKind, GroundSample } from './types';
export { ALPINE_ASSETS, ALPINE_VALLEY_CONFIG } from './types';

export interface BuiltAlpinePassWorld {
  readonly group: THREE.Group;
  readonly spawn: { x: number; y: number; z: number; heading: number };
  readonly lobbyPoses: AlpineLobbyPoses;
  readonly roadLengthMeters: number;
  readonly minimapData: OsmMapData;
  readonly stats: {
    roadKm: number;
    pines: number;
    grassTufts: number;
    wildflowers: number;
    chalets: number;
    boulders: number;
    signs: number;
  };
  /** Samples exact road/bridge/tunnel/pull-off/meadow height, normal, surface grip & open-world perimeter colliders. */
  sampleGround: (x: number, z: number, hintY?: number) => GroundSample;
  applyLightingPreset: (preset: LightingPreset) => void;
  /** Live hook for continuous Dynamic Time-of-Day sun vector, sun color & twilight lamp glow. */
  syncDynamicAtmosphere: (
    sunDir: THREE.Vector3,
    sunColorHex: number,
    nightGlowFactor: number,
  ) => void;
  update: (dt: number, cameraPos?: THREE.Vector3) => void;
  dispose: () => void;
}

/**
 * Swiss Alpine Pass — Open World 14+ km Scenic Road Network inside a 4,500m x 4,500m 360° Valley:
 * - 4 Interconnected Route Systems (Lakeside & Meadow Ring, Glacier Arch Bridge & Deep Forest,
 *   High Alpine Hairpins & 185m Illuminated Summit Tunnel, Chalet Village Loop & 3 Gravel Pull-offs)
 * - C1-Continuous Y/T Junctions with Flared Unmarked Asphalt Aprons (Zero Z-Fighting, Zero Bumps)
 * - Swiss Cantonal Blue/White Directional Road Signs at every Junction & Scenic Overlook
 * - Unlocked Open-World Free-Roam Meadows & Gravel Bays with Shore & Outer Cliff Perimeter Guards
 */
export function buildAlpinePassWorld(
  maxAnisotropy: number,
  initialPreset: LightingPreset,
): BuiltAlpinePassWorld {
  const group = new THREE.Group();
  group.name = 'SwissAlpineValleyWorld';

  const mats: AlpineMaterialBundle = createAlpineMaterialBundle(maxAnisotropy);
  const layout: BuiltValleyLayout = buildAlpineValleyLayout();
  const props: BuiltAlpineProps = buildAlpineWorldProps(layout, mats);
  const cloudDome: BuiltCloudDome = createAlpineCloudDome();

  // 1. Unified 4,500m x 4,500m Terrain Mesh (with GPU portal cutout for the 185m Summit Tunnel)
  const terrainMesh = new THREE.Mesh(layout.terrainGeo, mats.terrainMat);
  terrainMesh.name = 'AlpineValleyTerrain';
  terrainMesh.receiveShadow = true;
  terrainMesh.castShadow = false;
  group.add(terrainMesh);

  // 2. Multi-Route 2-Lane 2K Asphalt Network Ribbon
  const roadMesh = new THREE.Mesh(layout.roadMeshGeo, mats.roadMat);
  roadMesh.name = 'AlpineOpenWorldRoadNetwork';
  roadMesh.receiveShadow = true;
  roadMesh.castShadow = false;
  group.add(roadMesh);

  // 2b. Flared Unmarked Asphalt Y/T Junction Merge Aprons (polygonOffset -> zero Z-fighting!)
  if (layout.junctionApronGeo.attributes.position.count > 0) {
    const apronMesh = new THREE.Mesh(layout.junctionApronGeo, mats.junctionApronMat);
    apronMesh.name = 'AlpineJunctionMergeAprons';
    apronMesh.receiveShadow = true;
    apronMesh.castShadow = false;
    group.add(apronMesh);
  }

  // 2c. 3 Scenic Crushed-Gravel Overlook Pull-off Pads
  if (layout.pullOffGravelGeo.attributes.position.count > 0) {
    const pullOffMesh = new THREE.Mesh(layout.pullOffGravelGeo, mats.pullOffGravelMat);
    pullOffMesh.name = 'AlpineScenicGravelPullOffs';
    pullOffMesh.receiveShadow = true;
    pullOffMesh.castShadow = false;
    group.add(pullOffMesh);
  }

  // 3. Selective Cliffside Dry-Stone Retaining Walls
  if (layout.retainingWallGeo.attributes.position.count > 0) {
    const wallMesh = new THREE.Mesh(layout.retainingWallGeo, mats.wallMat);
    wallMesh.name = 'AlpineCliffRetainingWalls';
    wallMesh.receiveShadow = true;
    wallMesh.castShadow = false;
    group.add(wallMesh);
  }

  // 4. Turquoise Lake, Glacier Bridge, 185m Summit Tunnel, Swiss Signs, Forest, Chalets & Guardrails
  group.add(props.group);
  group.add(cloudDome.mesh);

  const halfRoad = ALPINE_VALLEY_CONFIG.roadWidth * 0.5; // 5.6m
  const waterLevel = ALPINE_VALLEY_CONFIG.waterLevel;
  const tun = layout.tunnelSpec;
  const br = layout.bridgeSpec;

  const sunStateScratch = createSunCycleState();
  evaluateSunCycle(getPresetCyclePhase(initialPreset.id), sunStateScratch);
  const activeSunDir = new THREE.Vector3(
    sunStateScratch.sunDirX,
    sunStateScratch.sunDirY,
    sunStateScratch.sunDirZ,
  ).normalize();
  let activeSunColorHex = sunStateScratch.sunColor;
  let activeNightGlow = sunStateScratch.nightGlow;
  mats.syncSunLighting(activeSunDir, activeSunColorHex);

  let elapsedSec = 0;
  const defaultCamPos = new THREE.Vector3();

  const computeRoadNormal = (s: { tx: number; ty: number; tz: number; rx: number; rz: number }) => {
    const nx = -s.rz * s.ty;
    const ny = s.rz * s.tx - s.rx * s.tz;
    const nz = s.rx * s.ty;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    const sign = ny >= 0 ? 1 : -1;
    return {
      nx: (nx / nLen) * sign,
      ny: (ny / nLen) * sign,
      nz: (nz / nLen) * sign,
    };
  };

  const sampleGround = (x: number, z: number, hintY?: number): GroundSample => {
    // --- A. 185m Summit Mountain Tunnel Interior (NEVER pop vehicle onto the 260m granite peak above!) ---
    const inTunnelX = x >= tun.xMin - 2.2 && x <= tun.xMax + 2.2;
    const tunLat = z - tun.zCenter;
    if (inTunnelX && Math.abs(tunLat) <= tun.halfWidth + 3.2) {
      const tunU = clamp01((x - tun.xMin) / (tun.xMax - tun.xMin));
      const tunDeckY = lerp(tun.westPortalY, tun.eastPortalY, tunU) + 0.06;
      const isOverheadAdminQuery = hintY !== undefined && hintY > tunDeckY + 24.0;

      if (!isOverheadAdminQuery) {
        const slopeX = (tun.eastPortalY - tun.westPortalY) / (tun.xMax - tun.xMin);
        const nLen = Math.hypot(-slopeX, 1, 0) || 1;
        // Inside tunnel heading West (-X): right vector is (0, -1) => signedLateral = -(z - zCenter)
        const signedLat = -tunLat;
        return {
          height: tunDeckY,
          nx: -slopeX / nLen,
          ny: 1 / nLen,
          nz: 0,
          onRoad: true,
          inTunnel: x >= tun.xMin && x <= tun.xMax,
          onBridge: false,
          surface: 'asphalt',
          distanceToRoad: Math.abs(tunLat),
          signedLateral: signedLat,
          roadX: x,
          roadY: tunDeckY,
          roadZ: tun.zCenter,
          roadRx: 0,
          roadRz: -1,
          // Concrete tunnel curb walls keep vehicles cleanly inside the bore!
          maxSafeLateral: halfRoad + 0.35,
        };
      }
    }

    // --- B. 120m Glacier Stone & Steel Arch Bridge Deck over the River Gorge ---
    const inBridgeX = x >= br.xMin - 2.0 && x <= br.xMax + 2.0;
    const brLat = z - br.zCenter;
    if (inBridgeX && Math.abs(brLat) <= br.deckWidth * 0.5 + 2.2) {
      const onDeckByHeight = hintY === undefined || hintY >= waterLevel + 3.2;
      if (onDeckByHeight) {
        const u = clamp01((x - br.xMin) / (br.xMax - br.xMin));
        const base = lerp(br.westBankY, br.eastBankY, u);
        const arch = Math.sin(u * Math.PI);
        const lift = Math.max(2.6, br.crestY - (br.eastBankY + br.westBankY) * 0.5);
        const deckY = base + arch * arch * lift + 0.06;

        const eps = 1.0;
        const uNext = clamp01((x + eps - br.xMin) / (br.xMax - br.xMin));
        const yNext =
          lerp(br.westBankY, br.eastBankY, uNext) +
          Math.pow(Math.sin(uNext * Math.PI), 2) * lift +
          0.06;
        const dYdX = (yNext - deckY) / eps;
        const nLen = Math.hypot(-dYdX, 1, 0) || 1;

        return {
          height: deckY,
          nx: -dYdX / nLen,
          ny: 1 / nLen,
          nz: 0,
          onRoad: true,
          inTunnel: false,
          onBridge: true,
          surface: 'asphalt',
          distanceToRoad: Math.abs(brLat),
          signedLateral: -brLat,
          roadX: x,
          roadY: deckY,
          roadZ: br.zCenter,
          roadRx: 0,
          roadRz: -1,
          // Stone & steel bridge parapets prevent falling into the river gorge
          maxSafeLateral: halfRoad + 0.4,
        };
      }
    }

    // --- C. Closest Network Road, Y/T Junction Aprons, Scenic Pull-offs & Free-Roam Meadows ---
    const hit = layout.findClosestRoad(x, z, hintY);
    const pullHit = layout.findPullOffAt(x, z);

    // Compute world-space perimeter push if entering deep lake/river water or outer sheer mountain walls
    let boundaryPushX: number | undefined;
    let boundaryPushZ: number | undefined;
    let boundaryPenetration: number | undefined;

    const wDepth = layout.getWaterDepth(x, z);
    if (wDepth > 0.22) {
      // Push smoothly back onto wet pebble shore along -grad(waterDepth)
      const eps = 2.5;
      const gx = layout.getWaterDepth(x + eps, z) - layout.getWaterDepth(x - eps, z);
      const gz = layout.getWaterDepth(x, z + eps) - layout.getWaterDepth(x, z - eps);
      const gLen = Math.hypot(gx, gz) || 1;
      boundaryPushX = -gx / gLen;
      boundaryPushZ = -gz / gLen;
      boundaryPenetration = (wDepth - 0.22) * 1.4;
    }

    // Cliff guardrail on outer edge of elevated Scenic Pull-off (`Summit Panorama Overlook`)
    if (pullHit && pullHit.pullOff.hasCliffGuardrail) {
      const po = pullHit.pullOff;
      const uAlong = THREE.MathUtils.clamp(
        ((x - po.x) * po.tx + (z - po.z) * po.tz) / Math.max(po.halfLength, 1e-3),
        -1,
        1,
      );
      const outCoord = (x - po.x) * po.ox + (z - po.z) * po.oz;
      const maxOut = po.depth * (0.5 - Math.pow(Math.abs(uAlong), 2.4) * 0.45) - 0.35;
      if (outCoord > maxOut) {
        boundaryPushX = -po.ox;
        boundaryPushZ = -po.oz;
        boundaryPenetration = outCoord - maxOut;
      }
    }

    if (hit) {
      const s = hit.sample;
      const jFlare = (1.0 - clamp01(s.junctionClearance / 22.0)) * (halfRoad * 0.75);
      const asphaltHalfW = halfRoad + 0.65 + jFlare;

      // Enforce hard cliffside guardrail on all zones where visual guardrails are placed (road side only)
      let cliffRailLimit: number | undefined;
      if (
        !s.isTunnel &&
        !s.isBridge &&
        s.junctionClearance >= 21.0 &&
        !pullHit &&
        hit.distXZ <= asphaltHalfW + 1.5
      ) {
        const sideSign = hit.signedLateral >= 0 ? 1 : -1;
        const checkX = s.x + s.rx * (halfRoad + 9.5) * sideSign;
        const checkZ = s.z + s.rz * (halfRoad + 9.5) * sideSign;
        const cliffDrop = s.y - layout.sampleTerrainHeight(checkX, checkZ);
        const isOuterHairpin =
          s.zone === 'hairpins' &&
          Math.abs(s.curvature) > ALPINE_VALLEY_CONFIG.guardrailCurvatureThreshold &&
          Math.sign(s.curvature) === sideSign;
        if (cliffDrop > 4.2 || isOuterHairpin) {
          cliffRailLimit = halfRoad + 0.45;
        }
      }

      if (hit.distXZ <= asphaltHalfW) {
        const rn = computeRoadNormal(s);
        return {
          height: s.y + 0.06,
          nx: rn.nx,
          ny: rn.ny,
          nz: rn.nz,
          onRoad: true,
          inTunnel: false,
          onBridge: false,
          surface: 'asphalt',
          distanceToRoad: hit.distXZ,
          signedLateral: hit.signedLateral,
          roadX: s.x,
          roadY: s.y + 0.06,
          roadZ: s.z,
          roadRx: s.rx,
          roadRz: s.rz,
          maxSafeLateral: cliffRailLimit,
          boundaryPushX,
          boundaryPushZ,
          boundaryPenetration,
        };
      }

      // Scenic Gravel Overlook Pull-off Pad (flush with road edge, gravel tire physics!)
      if (pullHit) {
        const po = pullHit.pullOff;
        const roadToBay = clamp01((hit.distXZ - asphaltHalfW) / 2.2);
        const padY = lerp(s.y + 0.06, po.y + 0.045, roadToBay);
        return {
          height: padY,
          nx: 0,
          ny: 1,
          nz: 0,
          onRoad: false,
          inTunnel: false,
          onBridge: false,
          surface: 'gravel',
          distanceToRoad: hit.distXZ,
          signedLateral: hit.signedLateral,
          roadX: s.x,
          roadY: s.y + 0.06,
          roadZ: s.z,
          roadRx: s.rx,
          roadRz: s.rz,
          boundaryPushX,
          boundaryPushZ,
          boundaryPenetration,
        };
      }

      // Open-World Off-Road Shoulder, Meadow, Forest Clearing or Lakeshore Pebbles
      // Query exact rendered terrain mesh triangles so tires never float or sink on grass/hills!
      const terrainY = layout.sampleTerrainMeshHeight(x, z);
      const tn = layout.sampleTerrainNormal(x, z);
      const shoulderDropEnd = asphaltHalfW + 1.05;
      const skirtBlend = clamp01((hit.distXZ - asphaltHalfW) / (shoulderDropEnd - asphaltHalfW));
      const blendedY = lerp(s.y + 0.06, terrainY, skirtBlend);

      // Outer Steep Mountain Wall / Peak Foot Perimeter Guard (only when roaming off-road!)
      if (boundaryPenetration === undefined && hit.distXZ > halfRoad + 7.5) {
        const basinR = Math.hypot((x + 20) / 1065, (z + 150) / 1045);
        if (tn.ny < 0.805) {
          const hLen = Math.hypot(tn.nx, tn.nz);
          if (hLen > 1e-3) {
            boundaryPushX = tn.nx / hLen;
            boundaryPushZ = tn.nz / hLen;
            boundaryPenetration = (0.805 - tn.ny) * 18.0;
          }
        } else if (basinR > 1.0) {
          const rLen = Math.hypot(x + 20, z + 150) || 1;
          boundaryPushX = -(x + 20) / rLen;
          boundaryPushZ = -(z + 150) / rLen;
          boundaryPenetration = (basinR - 1.0) * 45.0;
        }
      }

      const surface: DrivingSurfaceKind =
        wDepth > -3.4 || hit.distXZ < asphaltHalfW + 1.8 ? 'gravel' : 'grass';

      return {
        height: Math.max(blendedY, waterLevel - 0.08),
        nx: tn.nx,
        ny: tn.ny,
        nz: tn.nz,
        onRoad: false,
        inTunnel: false,
        onBridge: false,
        surface,
        distanceToRoad: hit.distXZ,
        signedLateral: hit.signedLateral,
        roadX: s.x,
        roadY: s.y + 0.06,
        roadZ: s.z,
        roadRx: s.rx,
        roadRz: s.rz,
        maxSafeLateral: cliffRailLimit,
        boundaryPushX,
        boundaryPushZ,
        boundaryPenetration,
      };
    }

    // Far Open-World Meadow / Outer Basin Fallback (exact rendered terrain mesh height)
    const th = layout.sampleTerrainMeshHeight(x, z);
    const tn = layout.sampleTerrainNormal(x, z);
    if (boundaryPenetration === undefined) {
      const basinR = Math.hypot((x + 20) / 1065, (z + 150) / 1045);
      if (tn.ny < 0.805) {
        const hLen = Math.hypot(tn.nx, tn.nz);
        if (hLen > 1e-3) {
          boundaryPushX = tn.nx / hLen;
          boundaryPushZ = tn.nz / hLen;
          boundaryPenetration = (0.805 - tn.ny) * 18.0;
        }
      } else if (basinR > 1.0) {
        const rLen = Math.hypot(x + 20, z + 150) || 1;
        boundaryPushX = -(x + 20) / rLen;
        boundaryPushZ = -(z + 150) / rLen;
        boundaryPenetration = (basinR - 1.0) * 45.0;
      }
    }

    return {
      height: Math.max(th, waterLevel - 0.08),
      nx: tn.nx,
      ny: tn.ny,
      nz: tn.nz,
      onRoad: false,
      inTunnel: false,
      onBridge: false,
      surface: wDepth > -3.4 ? 'gravel' : 'grass',
      distanceToRoad: 999,
      signedLateral: 0,
      roadX: x,
      roadY: th,
      roadZ: z,
      roadRx: 1,
      roadRz: 0,
      boundaryPushX,
      boundaryPushZ,
      boundaryPenetration,
    };
  };

  return {
    group,
    spawn: layout.lobbyPoses.spawn,
    lobbyPoses: layout.lobbyPoses,
    roadLengthMeters: layout.totalRoadLengthMeters,
    minimapData: layout.minimapData,
    stats: {
      roadKm: Math.round((layout.totalRoadLengthMeters / 1000) * 100) / 100,
      ...props.stats,
    },
    sampleGround,
    applyLightingPreset: (preset: LightingPreset) => {
      evaluateSunCycle(getPresetCyclePhase(preset.id), sunStateScratch);
      activeSunDir.set(sunStateScratch.sunDirX, sunStateScratch.sunDirY, sunStateScratch.sunDirZ).normalize();
      activeSunColorHex = sunStateScratch.sunColor;
      activeNightGlow = sunStateScratch.nightGlow;
      mats.syncSunLighting(activeSunDir, activeSunColorHex);
      const cu = (cloudDome.mesh.material as THREE.ShaderMaterial).uniforms;
      cu.uSunDir.value.copy(activeSunDir);
      cu.uSunColor.value.setHex(activeSunColorHex);
      cu.uTwilightFactor.value = sunStateScratch.twilightFactor;
    },
    syncDynamicAtmosphere: (sunDir, sunColorHex, nightGlowFactor) => {
      activeSunDir.copy(sunDir).normalize();
      activeSunColorHex = sunColorHex;
      activeNightGlow = nightGlowFactor;
      mats.syncSunLighting(activeSunDir, activeSunColorHex);
      const cu = (cloudDome.mesh.material as THREE.ShaderMaterial).uniforms;
      cu.uSunDir.value.copy(activeSunDir);
      cu.uSunColor.value.setHex(activeSunColorHex);
      cu.uTwilightFactor.value = clamp01((nightGlowFactor - 0.55) / 0.45) * 0.72;
    },
    update: (dt: number, cameraPos?: THREE.Vector3) => {
      elapsedSec += dt;
      mats.updateTime(elapsedSec);
      const camPos = cameraPos ?? defaultCamPos;
      props.updateWater(dt, activeSunDir, activeSunColorHex, activeNightGlow, camPos);
      cloudDome.update(dt, camPos);
    },
    dispose: () => {
      cloudDome.dispose();
      props.dispose();
      layout.terrainGeo.dispose();
      layout.roadMeshGeo.dispose();
      layout.junctionApronGeo.dispose();
      layout.pullOffGravelGeo.dispose();
      layout.retainingWallGeo.dispose();
      mats.dispose();
    },
  };
}
