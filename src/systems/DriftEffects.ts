import * as THREE from 'three';
import type { VehicleConfig } from '../data/vehicles/types';
import type {
  GroundHeightSampler,
  SurfaceMaterialKind,
  VehiclePhysicsState,
} from './VehiclePhysics';

const MAX_SMOKE_PARTICLES = 148;
const MAX_SKID_SEGMENTS = 540;
const SKID_SURFACE_OFFSET = 0.032;
const SKID_MIN_SEGMENT_LEN = 0.42;
const SKID_MAX_SEGMENT_LEN = 4.2;
const TELEPORT_BREAK_DIST_SQ = 20.25; // 4.5m squared jump breaks ribbon cleanly

interface WheelLayout {
  count: 1 | 2;
  rearOffsetZ: number;
  halfTrackX: number;
  skidWidth: number;
  smokeScale: number;
}

/**
 * Lightweight, mobile/iPad-first drift VFX system (strictly 2 Draw Calls total):
 * 1. Tire Smoke: single InstancedBufferGeometry ShaderMaterial billboard pool (148 puffs, Zero GC).
 * 2. Skidmarks: single dynamic ribbon ring-buffer BufferGeometry (540 quads, Zero GC).
 *
 * Automatically adapts rear contact layout per VehicleConfig:
 * - Cars (R35 / S15): 2 rear tire tracks & dual smoke emitters.
 * - Motorcycles (BMW S1000RR): 1 centered rear tire track & single smoke emitter.
 */
export class DriftEffects {
  public readonly root: THREE.Group;

  // --- Tire Smoke GPU Pool (1 Draw Call) ---
  private readonly smokeGeo: THREE.InstancedBufferGeometry;
  private readonly smokeMat: THREE.ShaderMaterial;
  private readonly smokeMesh: THREE.Mesh;
  private readonly smokeTex: THREE.CanvasTexture;
  private readonly smokePosSize = new Float32Array(MAX_SMOKE_PARTICLES * 4); // x, y, z, size
  private readonly smokeColorAlpha = new Float32Array(MAX_SMOKE_PARTICLES * 4); // r, g, b, alpha
  private readonly smokeRotation = new Float32Array(MAX_SMOKE_PARTICLES);
  private readonly smokePosSizeAttr: THREE.InstancedBufferAttribute;
  private readonly smokeColorAlphaAttr: THREE.InstancedBufferAttribute;
  private readonly smokeRotAttr: THREE.InstancedBufferAttribute;

  // Parallel CPU particle state (Zero per-frame object allocations)
  private readonly pActive = new Uint8Array(MAX_SMOKE_PARTICLES);
  private readonly pPosX = new Float32Array(MAX_SMOKE_PARTICLES);
  private readonly pPosY = new Float32Array(MAX_SMOKE_PARTICLES);
  private readonly pPosZ = new Float32Array(MAX_SMOKE_PARTICLES);
  private readonly pVelX = new Float32Array(MAX_SMOKE_PARTICLES);
  private readonly pVelY = new Float32Array(MAX_SMOKE_PARTICLES);
  private readonly pVelZ = new Float32Array(MAX_SMOKE_PARTICLES);
  private readonly pAge = new Float32Array(MAX_SMOKE_PARTICLES);
  private readonly pLife = new Float32Array(MAX_SMOKE_PARTICLES);
  private readonly pStartSize = new Float32Array(MAX_SMOKE_PARTICLES);
  private readonly pEndSize = new Float32Array(MAX_SMOKE_PARTICLES);
  private readonly pPeakAlpha = new Float32Array(MAX_SMOKE_PARTICLES);
  private readonly pRot = new Float32Array(MAX_SMOKE_PARTICLES);
  private readonly pRotVel = new Float32Array(MAX_SMOKE_PARTICLES);
  private readonly pBaseR = new Float32Array(MAX_SMOKE_PARTICLES);
  private readonly pBaseG = new Float32Array(MAX_SMOKE_PARTICLES);
  private readonly pBaseB = new Float32Array(MAX_SMOKE_PARTICLES);
  private smokeCursor = 0;
  private smokeSpawnAccum = 0;
  private activeSmokeCount = 0;

  // --- Skidmarks Ribbon Ring-Buffer (1 Draw Call) ---
  private readonly skidGeo: THREE.BufferGeometry;
  private readonly skidMat: THREE.MeshBasicMaterial;
  private readonly skidMesh: THREE.Mesh;
  private readonly skidTex: THREE.CanvasTexture;
  private readonly skidPositions = new Float32Array(MAX_SKID_SEGMENTS * 4 * 3);
  private readonly skidColors = new Float32Array(MAX_SKID_SEGMENTS * 4 * 4);
  private readonly skidUvs = new Float32Array(MAX_SKID_SEGMENTS * 4 * 2);
  private readonly skidPosAttr: THREE.BufferAttribute;
  private readonly skidColorAttr: THREE.BufferAttribute;
  private skidCursor = 0;
  private hasSkidMarks = false;

  // Per-wheel ribbon continuity state (index 0 & 1)
  private readonly prevValid = new Uint8Array(2);
  private readonly prevPosX = new Float32Array(2);
  private readonly prevPosY = new Float32Array(2);
  private readonly prevPosZ = new Float32Array(2);
  private readonly prevRightX = new Float32Array(2);
  private readonly prevRightY = new Float32Array(2);
  private readonly prevRightZ = new Float32Array(2);
  private readonly prevAlpha = new Float32Array(2);
  private readonly prevR = new Float32Array(2);
  private readonly prevG = new Float32Array(2);
  private readonly prevB = new Float32Array(2);

  // Reusable tracking fields (Zero GC)
  private lastVehicleId = '';
  private lastVehX = 0;
  private lastVehZ = 0;
  private hasLastVehPos = false;
  private cachedWheelLayout: WheelLayout = {
    count: 2,
    rearOffsetZ: 1.35,
    halfTrackX: 0.82,
    skidWidth: 0.27,
    smokeScale: 1.0,
  };
  private rngState = 0x1337c0de;

  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'DriftEffects';

    // 1. Build Tire Smoke Instanced Billboard System
    this.smokeTex = createSoftSmokeTexture();
    const baseQuad = new THREE.PlaneGeometry(1, 1);
    this.smokeGeo = new THREE.InstancedBufferGeometry();
    this.smokeGeo.index = baseQuad.index;
    this.smokeGeo.attributes.position = baseQuad.attributes.position;
    this.smokeGeo.attributes.uv = baseQuad.attributes.uv;
    this.smokeGeo.instanceCount = MAX_SMOKE_PARTICLES;

    this.smokePosSizeAttr = new THREE.InstancedBufferAttribute(this.smokePosSize, 4);
    this.smokePosSizeAttr.setUsage(THREE.DynamicDrawUsage);
    this.smokeColorAlphaAttr = new THREE.InstancedBufferAttribute(this.smokeColorAlpha, 4);
    this.smokeColorAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.smokeRotAttr = new THREE.InstancedBufferAttribute(this.smokeRotation, 1);
    this.smokeRotAttr.setUsage(THREE.DynamicDrawUsage);

    this.smokeGeo.setAttribute('aPosSize', this.smokePosSizeAttr);
    this.smokeGeo.setAttribute('aColorAlpha', this.smokeColorAlphaAttr);
    this.smokeGeo.setAttribute('aRotation', this.smokeRotAttr);

    this.smokeMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: this.smokeTex },
        uAmbientTint: { value: new THREE.Color(0xf2f4f7) },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aPosSize;
        attribute vec4 aColorAlpha;
        attribute float aRotation;
        varying vec2 vUv;
        varying vec4 vColorAlpha;

        void main() {
          vUv = uv;
          vColorAlpha = aColorAlpha;

          if (aColorAlpha.a <= 0.002 || aPosSize.w <= 0.001) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }

          float c = cos(aRotation);
          float s = sin(aRotation);
          vec2 rotated = vec2(
            position.x * c - position.y * s,
            position.x * s + position.y * c
          ) * aPosSize.w;

          vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vec3 worldPos = aPosSize.xyz + camRight * rotated.x + camUp * rotated.y;

          gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform vec3 uAmbientTint;
        varying vec2 vUv;
        varying vec4 vColorAlpha;

        void main() {
          vec4 tex = texture2D(uMap, vUv);
          float alpha = tex.a * vColorAlpha.a;
          if (alpha < 0.006) discard;
          gl_FragColor = vec4(tex.rgb * vColorAlpha.rgb * uAmbientTint, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
    });

    this.smokeMesh = new THREE.Mesh(this.smokeGeo, this.smokeMat);
    this.smokeMesh.name = 'TireSmokePool';
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.renderOrder = 14;
    this.root.add(this.smokeMesh);

    // 2. Build Skidmarks Dynamic Ribbon Ring-Buffer
    this.skidTex = createSkidmarkTexture();
    const indices = new Uint16Array(MAX_SKID_SEGMENTS * 6);
    for (let i = 0; i < MAX_SKID_SEGMENTS; i++) {
      const vBase = i * 4;
      const iBase = i * 6;
      indices[iBase + 0] = vBase + 0;
      indices[iBase + 1] = vBase + 1;
      indices[iBase + 2] = vBase + 2;
      indices[iBase + 3] = vBase + 2;
      indices[iBase + 4] = vBase + 1;
      indices[iBase + 5] = vBase + 3;

      const uBase = i * 8;
      this.skidUvs[uBase + 0] = 0;
      this.skidUvs[uBase + 1] = 0;
      this.skidUvs[uBase + 2] = 1;
      this.skidUvs[uBase + 3] = 0;
      this.skidUvs[uBase + 4] = 0;
      this.skidUvs[uBase + 5] = 1;
      this.skidUvs[uBase + 6] = 1;
      this.skidUvs[uBase + 7] = 1;
    }

    this.skidGeo = new THREE.BufferGeometry();
    this.skidGeo.setIndex(new THREE.BufferAttribute(indices, 1));
    this.skidPosAttr = new THREE.BufferAttribute(this.skidPositions, 3);
    this.skidPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.skidColorAttr = new THREE.BufferAttribute(this.skidColors, 4);
    this.skidColorAttr.setUsage(THREE.DynamicDrawUsage);

    this.skidGeo.setAttribute('position', this.skidPosAttr);
    this.skidGeo.setAttribute('color', this.skidColorAttr);
    this.skidGeo.setAttribute('uv', new THREE.BufferAttribute(this.skidUvs, 2));

    this.skidMat = new THREE.MeshBasicMaterial({
      map: this.skidTex,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });

    this.skidMesh = new THREE.Mesh(this.skidGeo, this.skidMat);
    this.skidMesh.name = 'SkidmarkRibbon';
    this.skidMesh.frustumCulled = false;
    this.skidMesh.renderOrder = 3;
    this.root.add(this.skidMesh);
  }

  /** Cuts active skidmark ribbons cleanly (call on vehicle switch, teleport, or reset). */
  public breakMarks(): void {
    this.prevValid[0] = 0;
    this.prevValid[1] = 0;
    this.smokeSpawnAccum = 0;
    this.hasLastVehPos = false;
  }

  /** Clears all existing tire smoke puffs and skidmarks (call on map switch or return to title). */
  public reset(): void {
    this.breakMarks();
    this.lastVehicleId = '';

    this.pActive.fill(0);
    this.smokeColorAlpha.fill(0);
    this.smokePosSize.fill(0);
    this.activeSmokeCount = 0;
    this.smokeCursor = 0;
    this.smokePosSizeAttr.needsUpdate = true;
    this.smokeColorAlphaAttr.needsUpdate = true;

    this.skidPositions.fill(0);
    this.skidColors.fill(0);
    this.skidCursor = 0;
    this.hasSkidMarks = false;
    this.skidPosAttr.needsUpdate = true;
    this.skidColorAttr.needsUpdate = true;
  }

  /** Shifts all active smoke puffs and skidmark vertices seamlessly during Floating Origin rebasing. */
  public shiftOrigin(dx: number, dy: number, dz: number): void {
    if (this.activeSmokeCount > 0) {
      for (let i = 0; i < MAX_SMOKE_PARTICLES; i++) {
        if (!this.pActive[i]) continue;
        this.pPosX[i] += dx;
        this.pPosY[i] += dy;
        this.pPosZ[i] += dz;
        const p4 = i * 4;
        this.smokePosSize[p4 + 0] += dx;
        this.smokePosSize[p4 + 1] += dy;
        this.smokePosSize[p4 + 2] += dz;
      }
      this.smokePosSizeAttr.needsUpdate = true;
    }

    if (this.hasSkidMarks) {
      for (let i = 0; i < MAX_SKID_SEGMENTS * 4; i++) {
        const p3 = i * 3;
        this.skidPositions[p3 + 0] += dx;
        this.skidPositions[p3 + 1] += dy;
        this.skidPositions[p3 + 2] += dz;
      }
      this.skidPosAttr.needsUpdate = true;
    }

    for (let w = 0; w < 2; w++) {
      if (!this.prevValid[w]) continue;
      this.prevPosX[w] += dx;
      this.prevPosY[w] += dy;
      this.prevPosZ[w] += dz;
    }
    this.lastVehX += dx;
    this.lastVehZ += dz;
  }

  /**
   * Advances smoke particles & emits new smoke puffs + skidmark quads cleanly with Zero GC allocations.
   */
  public update(
    state: Readonly<VehiclePhysicsState>,
    config: Readonly<VehicleConfig>,
    groundSampler: GroundHeightSampler | null,
    dt: number,
    nightFactor: number,
    paused: boolean,
  ): void {
    // Smoothly darken smoke tint during sunset/night so puffs never glow unnaturally bright
    const nf = THREE.MathUtils.clamp(nightFactor, 0, 1);
    const tintBright = THREE.MathUtils.lerp(0.95, 0.44, nf);
    this.smokeMat.uniforms.uAmbientTint.value.setRGB(
      tintBright * (1 + nf * 0.06),
      tintBright,
      tintBright * (1.02 - nf * 0.08),
    );

    // Detect vehicle switch & cache layout data once per vehicle
    if (config.id !== this.lastVehicleId) {
      this.lastVehicleId = config.id;
      this.cachedWheelLayout = computeRearWheelLayout(config);
      this.breakMarks();
    }

    // Detect sudden teleport / respawn jump and cleanly break skidmarks
    if (this.hasLastVehPos) {
      const dx = state.position.x - this.lastVehX;
      const dz = state.position.z - this.lastVehZ;
      if (dx * dx + dz * dz > TELEPORT_BREAK_DIST_SQ) {
        this.breakMarks();
      }
    }
    this.lastVehX = state.position.x;
    this.lastVehZ = state.position.z;
    this.hasLastVehPos = true;

    const clampedDt = dt > 0 ? Math.min(dt, 0.05) : 0;
    // Keep active skidmarks intact when paused (e.g., opening Settings/Changelog mid-drift)
    if (paused || clampedDt <= 0) {
      return;
    }

    // 1. Update existing smoke particles (always zero allocation)
    if (this.activeSmokeCount > 0) {
      this.stepSmokeParticles(clampedDt);
    }

    // 2. Check emission condition (active drift OR high-speed handbrake slide)
    const speedKmh = state.speedKmh;
    const absDriftDeg = Math.abs(state.driftAngle);
    const hbSliding = state.handbrake && speedKmh > 20;
    const shouldEmit = (state.isDrifting && speedKmh > 14) || hbSliding;

    if (!shouldEmit) {
      // Cleanly cut active skidmark ribbons when straight or stopped
      this.prevValid[0] = 0;
      this.prevValid[1] = 0;
      this.smokeSpawnAccum = 0;
      return;
    }

    // Compute normalized intensity from drift angle + speed (+ subtle boost on handbrake lock)
    const angleNorm = THREE.MathUtils.clamp((absDriftDeg - 5) / 36, 0, 1);
    const speedNorm = THREE.MathUtils.clamp((speedKmh - 14) / 92, 0, 1);
    const hbBoost = state.handbrake ? 0.42 : 0;
    const intensity = THREE.MathUtils.clamp(
      Math.max(angleNorm * 0.85, hbBoost) * (0.38 + speedNorm * 0.72),
      0.16,
      1.0,
    );

    // Precompute vehicle rear-axle world basis (forward = -Z, right = +X)
    const sinH = Math.sin(state.heading);
    const cosH = Math.cos(state.heading);
    const backX = sinH;
    const backZ = cosH;
    const rightX = cosH;
    const rightZ = -sinH;

    const layout = this.cachedWheelLayout;
    const axleBaseX = state.position.x + backX * layout.rearOffsetZ;
    const axleBaseZ = state.position.z + backZ * layout.rearOffsetZ;

    // Sample surface tint colors once per frame
    const surface: SurfaceMaterialKind = state.surface;
    const skidBaseR = surface === 'gravel' ? 0.27 : surface === 'grass' ? 0.17 : 0.06;
    const skidBaseG = surface === 'gravel' ? 0.23 : surface === 'grass' ? 0.18 : 0.06;
    const skidBaseB = surface === 'gravel' ? 0.18 : surface === 'grass' ? 0.11 : 0.07;
    const skidAlpha = THREE.MathUtils.clamp(
      (0.24 + intensity * 0.56) * (surface === 'grass' ? 0.65 : surface === 'gravel' ? 0.72 : 1.0),
      0,
      0.8,
    );

    const smokeR = surface === 'gravel' ? 0.76 : surface === 'grass' ? 0.64 : 0.90;
    const smokeG = surface === 'gravel' ? 0.68 : surface === 'grass' ? 0.62 : 0.92;
    const smokeB = surface === 'gravel' ? 0.56 : surface === 'grass' ? 0.49 : 0.94;

    // Accumulate smoke spawns smoothly (18..48 puffs/sec per axle scaled by drift intensity)
    const spawnsPerSec = (18 + intensity * 30) * (layout.count === 1 ? 0.85 : 1.0);
    this.smokeSpawnAccum += spawnsPerSec * clampedDt;
    const spawnBatch = Math.min(Math.floor(this.smokeSpawnAccum), 3);
    this.smokeSpawnAccum -= spawnBatch;

    let skidDirty = false;
    let smokeDirty = false;

    for (let w = 0; w < layout.count; w++) {
      const sideSign = layout.count === 1 ? 0 : w === 0 ? -1 : 1;
      const lateralOffset = sideSign * layout.halfTrackX;
      const wx = axleBaseX + rightX * lateralOffset;
      const wz = axleBaseZ + rightZ * lateralOffset;

      let wy = state.position.y;
      let nx = 0;
      let ny = 1;
      let nz = 0;
      if (groundSampler) {
        const sample = groundSampler(wx, wz, state.position.y);
        wy = sample.height;
        nx = sample.nx;
        ny = sample.ny;
        nz = sample.nz;
      }

      // 2a. Advance Skidmark Ribbon Ring-Buffer for this rear tire
      const sy = wy + SKID_SURFACE_OFFSET;
      if (this.prevValid[w]) {
        const dx = wx - this.prevPosX[w];
        const dy = sy - this.prevPosY[w];
        const dz = wz - this.prevPosZ[w];
        const distSq = dx * dx + dy * dy + dz * dz;

        if (distSq > SKID_MAX_SEGMENT_LEN * SKID_MAX_SEGMENT_LEN) {
          // Break ribbon cleanly across unexpected large step
          this.prevValid[w] = 0;
          this.prevPosX[w] = wx;
          this.prevPosY[w] = sy;
          this.prevPosZ[w] = wz;
          this.prevRightX[w] = rightX;
          this.prevRightY[w] = 0;
          this.prevRightZ[w] = rightZ;
          this.prevAlpha[w] = 0;
        } else if (distSq >= SKID_MIN_SEGMENT_LEN * SKID_MIN_SEGMENT_LEN) {
          const invLen = 1 / Math.sqrt(distSq);
          const dirX = dx * invLen;
          const dirY = dy * invLen;
          const dirZ = dz * invLen;

          // Cross(dir, normal) gives tangent vector perpendicular to tire path & flat to road
          let rX = dirY * nz - dirZ * ny;
          let rY = dirZ * nx - dirX * nz;
          let rZ = dirX * ny - dirY * nx;
          const rLen = Math.hypot(rX, rY, rZ);
          if (rLen > 1e-4) {
            rX /= rLen;
            rY /= rLen;
            rZ /= rLen;
          } else {
            rX = rightX;
            rY = 0;
            rZ = rightZ;
          }

          const halfW = layout.skidWidth * 0.5;
          const vBase = this.skidCursor * 4;
          const pBase = vBase * 3;
          const cBase = vBase * 4;

          const pX = this.prevPosX[w];
          const pY = this.prevPosY[w];
          const pZ = this.prevPosZ[w];
          const prX = this.prevRightX[w];
          const prY = this.prevRightY[w];
          const prZ = this.prevRightZ[w];

          // Prev left, Prev right
          this.skidPositions[pBase + 0] = pX - prX * halfW;
          this.skidPositions[pBase + 1] = pY - prY * halfW;
          this.skidPositions[pBase + 2] = pZ - prZ * halfW;
          this.skidPositions[pBase + 3] = pX + prX * halfW;
          this.skidPositions[pBase + 4] = pY + prY * halfW;
          this.skidPositions[pBase + 5] = pZ + prZ * halfW;
          // Curr left, Curr right
          this.skidPositions[pBase + 6] = wx - rX * halfW;
          this.skidPositions[pBase + 7] = wy + SKID_SURFACE_OFFSET - rY * halfW;
          this.skidPositions[pBase + 8] = wz - rZ * halfW;
          this.skidPositions[pBase + 9] = wx + rX * halfW;
          this.skidPositions[pBase + 10] = wy + SKID_SURFACE_OFFSET + rY * halfW;
          this.skidPositions[pBase + 11] = wz + rZ * halfW;

          // Smooth vertex color & alpha interpolation from previous edge to current edge
          const pR = this.prevR[w];
          const pG = this.prevG[w];
          const pB = this.prevB[w];
          const pA = this.prevAlpha[w];

          this.skidColors[cBase + 0] = pR;
          this.skidColors[cBase + 1] = pG;
          this.skidColors[cBase + 2] = pB;
          this.skidColors[cBase + 3] = pA;
          this.skidColors[cBase + 4] = pR;
          this.skidColors[cBase + 5] = pG;
          this.skidColors[cBase + 6] = pB;
          this.skidColors[cBase + 7] = pA;
          this.skidColors[cBase + 8] = skidBaseR;
          this.skidColors[cBase + 9] = skidBaseG;
          this.skidColors[cBase + 10] = skidBaseB;
          this.skidColors[cBase + 11] = skidAlpha;
          this.skidColors[cBase + 12] = skidBaseR;
          this.skidColors[cBase + 13] = skidBaseG;
          this.skidColors[cBase + 14] = skidBaseB;
          this.skidColors[cBase + 15] = skidAlpha;

          this.skidCursor = (this.skidCursor + 1) % MAX_SKID_SEGMENTS;
          this.hasSkidMarks = true;
          skidDirty = true;

          this.prevPosX[w] = wx;
          this.prevPosY[w] = sy;
          this.prevPosZ[w] = wz;
          this.prevRightX[w] = rX;
          this.prevRightY[w] = rY;
          this.prevRightZ[w] = rZ;
          this.prevAlpha[w] = skidAlpha;
          this.prevR[w] = skidBaseR;
          this.prevG[w] = skidBaseG;
          this.prevB[w] = skidBaseB;
        }
      } else {
        // First contact of a new skidmark starts at alpha 0 for a soft feathered entry
        this.prevValid[w] = 1;
        this.prevPosX[w] = wx;
        this.prevPosY[w] = sy;
        this.prevPosZ[w] = wz;
        this.prevRightX[w] = rightX;
        this.prevRightY[w] = 0;
        this.prevRightZ[w] = rightZ;
        this.prevAlpha[w] = 0;
        this.prevR[w] = skidBaseR;
        this.prevG[w] = skidBaseG;
        this.prevB[w] = skidBaseB;
      }

      // 2b. Emit Tire Smoke Puffs from rear contact patch
      for (let s = 0; s < spawnBatch; s++) {
        this.spawnSmokePuff(
          wx + (this.nextRand() - 0.5) * 0.22,
          wy + 0.16 + this.nextRand() * 0.1,
          wz + (this.nextRand() - 0.5) * 0.22,
          state.velocity.x * 0.14 + (backX * 1.4 + rightX * sideSign * 0.85) + (this.nextRand() - 0.5) * 1.6,
          0.55 + intensity * 1.05 + this.nextRand() * 0.55,
          state.velocity.z * 0.14 + (backZ * 1.4 + rightZ * sideSign * 0.85) + (this.nextRand() - 0.5) * 1.6,
          (0.68 + intensity * 0.58) * layout.smokeScale * (0.82 + this.nextRand() * 0.36),
          (2.65 + intensity * 2.55) * layout.smokeScale * (0.8 + this.nextRand() * 0.42),
          1.15 + this.nextRand() * 0.85 + intensity * 0.55,
          (0.24 + intensity * 0.34) * (surface === 'grass' ? 0.72 : 1.0),
          smokeR,
          smokeG,
          smokeB,
        );
        smokeDirty = true;
      }
    }

    if (skidDirty) {
      this.skidPosAttr.needsUpdate = true;
      this.skidColorAttr.needsUpdate = true;
    }
    if (smokeDirty) {
      this.smokePosSizeAttr.needsUpdate = true;
      this.smokeColorAlphaAttr.needsUpdate = true;
      this.smokeRotAttr.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.root.remove(this.smokeMesh);
    this.root.remove(this.skidMesh);
    this.smokeGeo.dispose();
    this.smokeMat.dispose();
    this.smokeTex.dispose();
    this.skidGeo.dispose();
    this.skidMat.dispose();
    this.skidTex.dispose();
  }

  private spawnSmokePuff(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    startSize: number,
    endSize: number,
    life: number,
    peakAlpha: number,
    r: number,
    g: number,
    b: number,
  ): void {
    const idx = this.smokeCursor;
    this.smokeCursor = (this.smokeCursor + 1) % MAX_SMOKE_PARTICLES;

    if (!this.pActive[idx]) {
      this.pActive[idx] = 1;
      this.activeSmokeCount++;
    }

    this.pPosX[idx] = x;
    this.pPosY[idx] = y;
    this.pPosZ[idx] = z;
    this.pVelX[idx] = vx;
    this.pVelY[idx] = vy;
    this.pVelZ[idx] = vz;
    this.pAge[idx] = 0;
    this.pLife[idx] = life;
    this.pStartSize[idx] = startSize;
    this.pEndSize[idx] = endSize;
    this.pPeakAlpha[idx] = peakAlpha;
    this.pRot[idx] = this.nextRand() * Math.PI * 2;
    this.pRotVel[idx] = (this.nextRand() - 0.5) * 1.15;
    this.pBaseR[idx] = r;
    this.pBaseG[idx] = g;
    this.pBaseB[idx] = b;

    const p4 = idx * 4;
    this.smokePosSize[p4 + 0] = x;
    this.smokePosSize[p4 + 1] = y;
    this.smokePosSize[p4 + 2] = z;
    this.smokePosSize[p4 + 3] = startSize;
    this.smokeColorAlpha[p4 + 0] = r;
    this.smokeColorAlpha[p4 + 1] = g;
    this.smokeColorAlpha[p4 + 2] = b;
    this.smokeColorAlpha[p4 + 3] = peakAlpha * 0.25;
    this.smokeRotation[idx] = this.pRot[idx];
  }

  private stepSmokeParticles(dt: number): void {
    const drag = Math.exp(-1.95 * dt);
    const dragY = Math.exp(-0.65 * dt);
    let activeRemaining = 0;

    for (let i = 0; i < MAX_SMOKE_PARTICLES; i++) {
      if (!this.pActive[i]) continue;

      const age = this.pAge[i] + dt;
      const life = this.pLife[i];
      const p4 = i * 4;

      if (age >= life) {
        this.pActive[i] = 0;
        this.smokeColorAlpha[p4 + 3] = 0;
        this.smokePosSize[p4 + 3] = 0;
        continue;
      }

      activeRemaining++;
      this.pAge[i] = age;

      const t = age / life;
      // Air drag slows horizontal throw while warm tire smoke drifts gently upward
      const vx = this.pVelX[i] * drag;
      const vz = this.pVelZ[i] * drag;
      const vy = this.pVelY[i] * dragY + 0.12 * dt;
      this.pVelX[i] = vx;
      this.pVelY[i] = vy;
      this.pVelZ[i] = vz;

      const x = this.pPosX[i] + vx * dt;
      const y = this.pPosY[i] + vy * dt;
      const z = this.pPosZ[i] + vz * dt;
      this.pPosX[i] = x;
      this.pPosY[i] = y;
      this.pPosZ[i] = z;

      const rot = this.pRot[i] + this.pRotVel[i] * dt;
      this.pRot[i] = rot;

      // Ease-out expansion curve
      const growT = 1 - (1 - t) * (1 - t);
      const size = this.pStartSize[i] + (this.pEndSize[i] - this.pStartSize[i]) * growT;

      // Smooth fade-in (0..0.14) -> gentle cubic fade-out (0.14..1.0)
      let envelope: number;
      if (t < 0.14) {
        envelope = t / 0.14;
      } else {
        const out = 1 - (t - 0.14) / 0.86;
        envelope = out * out;
      }

      this.smokePosSize[p4 + 0] = x;
      this.smokePosSize[p4 + 1] = y;
      this.smokePosSize[p4 + 2] = z;
      this.smokePosSize[p4 + 3] = size;
      this.smokeColorAlpha[p4 + 0] = this.pBaseR[i];
      this.smokeColorAlpha[p4 + 1] = this.pBaseG[i];
      this.smokeColorAlpha[p4 + 2] = this.pBaseB[i];
      this.smokeColorAlpha[p4 + 3] = this.pPeakAlpha[i] * envelope;
      this.smokeRotation[i] = rot;
    }

    this.activeSmokeCount = activeRemaining;
    this.smokePosSizeAttr.needsUpdate = true;
    this.smokeColorAlphaAttr.needsUpdate = true;
    this.smokeRotAttr.needsUpdate = true;
  }

  /** Fast allocation-free xorshift32 PRNG */
  private nextRand(): number {
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return this.rngState / 4294967296;
  }
}

function computeRearWheelLayout(config: Readonly<VehicleConfig>): WheelLayout {
  const isMotorcycle =
    Boolean(config.physics.maxLeanAngleDeg && config.physics.maxLeanAngleDeg > 0) ||
    config.model.wheels.rl === config.model.wheels.rr;

  if (isMotorcycle) {
    return {
      count: 1,
      rearOffsetZ: config.physics.wheelbase * 0.5,
      halfTrackX: 0,
      skidWidth: 0.19,
      smokeScale: 0.72,
    };
  }

  return {
    count: 2,
    rearOffsetZ: config.physics.wheelbase * 0.48,
    halfTrackX: Math.max(0.62, config.model.dimensions.width * 0.41),
    skidWidth: 0.27,
    smokeScale: 1.0,
  };
}

/** Generates a silky, organic multi-lobe radial cloud texture (128x128) on an offscreen canvas. */
function createSoftSmokeTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, size, size);

    // Layered soft cloud lobes for fluffy billowing silhouette (never blocky!)
    const lobes: Array<[number, number, number, number]> = [
      [64, 64, 58, 0.52],
      [48, 56, 38, 0.34],
      [80, 58, 36, 0.32],
      [60, 44, 34, 0.28],
      [66, 78, 36, 0.26],
      [44, 72, 28, 0.22],
      [84, 72, 26, 0.2],
    ];

    for (const [cx, cy, r, a] of lobes) {
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      grad.addColorStop(0, `rgba(255, 255, 255, ${a})`);
      grad.addColorStop(0.42, `rgba(246, 248, 252, ${a * 0.65})`);
      grad.addColorStop(0.75, `rgba(232, 236, 242, ${a * 0.22})`);
      grad.addColorStop(1, 'rgba(228, 232, 238, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Soft radial vignette mask guarantees zero edge clipping at quad borders
    ctx.globalCompositeOperation = 'destination-in';
    const mask = ctx.createRadialGradient(64, 64, 18, 64, 64, 62);
    mask.addColorStop(0, 'rgba(255, 255, 255, 1)');
    mask.addColorStop(0.7, 'rgba(255, 255, 255, 0.72)');
    mask.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = mask;
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'source-over';
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Generates a soft-edged rubber tire tread ribbon texture (64x32) for natural skidmarks. */
function createSkidmarkTexture(): THREE.CanvasTexture {
  const w = 64;
  const h = 32;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, w, h);
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 0)');
    grad.addColorStop(0.12, 'rgba(255, 255, 255, 0.86)');
    grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.42)'); // tire groove
    grad.addColorStop(0.36, 'rgba(255, 255, 255, 0.96)');
    grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.48)'); // center groove
    grad.addColorStop(0.58, 'rgba(255, 255, 255, 0.96)');
    grad.addColorStop(0.72, 'rgba(255, 255, 255, 0.42)'); // tire groove
    grad.addColorStop(0.88, 'rgba(255, 255, 255, 0.86)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}
