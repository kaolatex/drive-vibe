import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CameraTarget } from '../core/Camera';
import type { InputState } from '../core/Input';
import type { VehicleConfig } from '../data/vehicles/types';
import {
  EngineAudio,
  type AudioPlaybackMode,
  type EngineAudioTelemetry,
} from '../systems/EngineAudio';
import {
  VehiclePhysics,
  type GroundHeightSampler,
  type VehiclePhysicsState,
} from '../systems/VehiclePhysics';

export type ModelLoadStatus = 'loading' | 'glb' | 'placeholder';

interface MappedWheel {
  /** Node spun around its local X-axis for forward/reverse rolling */
  spinNode: THREE.Object3D;
  /** Optional pivot node rotated around its local Y-axis for front-wheel steering */
  steerPivot?: THREE.Object3D;
  /** Direction multiplier (+1 or -1) for rolling spin */
  spinDirection: number;
}

const HEADLIGHT_EMISSIVE_INTENSITY = 2.4;
const TAILLIGHT_IDLE_INTENSITY = 1.15;
const TAILLIGHT_BRAKE_INTENSITY = 4.2;

/**
 * Vehicle entity combining external GLB loading (with simple box + 4-cylinder fallback),
 * automatic wheel & headlight/taillight emissive mapping, VehiclePhysics simulation,
 * and decoupled EngineAudio telemetry playback.
 */
export class Vehicle {
  public readonly config: VehicleConfig;
  public readonly root: THREE.Group;

  private readonly bodyGroup: THREE.Group;
  private readonly contactShadowMesh: THREE.Mesh;
  private readonly contactShadowTex: THREE.CanvasTexture;
  private readonly physics: VehiclePhysics;
  private readonly audio: EngineAudio;

  private visualRoot: THREE.Object3D | null = null;
  private modelStatus: ModelLoadStatus = 'loading';
  private mappedWheels: MappedWheel[] = [];
  private headlightMaterials: THREE.MeshStandardMaterial[] = [];
  private taillightMaterials: THREE.MeshStandardMaterial[] = [];
  private currentTaillightIntensity = TAILLIGHT_IDLE_INTENSITY;
  private environmentNightFactor = 0;
  private smoothedHeadlightBeam = 0;
  private readonly headlightSpot: THREE.SpotLight;
  private readonly headlightTarget: THREE.Object3D;
  private smoothedLeanAngle = 0;
  private disposed = false;
  private fetchAbortController: AbortController | null = null;

  // Reusable objects for zero-allocation per-frame camera/audio updates
  private readonly renderPosition = new THREE.Vector3();
  private renderHeading = 0;
  private readonly cameraTarget: CameraTarget;
  private readonly audioTelemetry: EngineAudioTelemetry = {
    rpm: 0,
    maxRpm: 0,
    throttle: 0,
    speed: 0,
    gearChanged: false,
    isDrifting: false,
    driftAngle: 0,
  };

  constructor(config: VehicleConfig) {
    this.config = config;
    this.root = new THREE.Group();
    this.root.name = `Vehicle_${config.id}`;

    this.bodyGroup = new THREE.Group();
    this.root.add(this.bodyGroup);

    // Grounded Contact AO Shadow Plane (stays flat on terrain slopes even when motorcycle leans 36°!)
    const isMotorcycle = Boolean(config.physics.maxLeanAngleDeg && config.physics.maxLeanAngleDeg > 0);
    this.contactShadowTex = createContactAoTexture(isMotorcycle);
    const aoWidth = isMotorcycle
      ? Math.max(0.95, config.model.dimensions.width * 1.18)
      : config.model.dimensions.width * 1.18;
    const aoLength = config.model.dimensions.length * 1.10;
    const aoGeo = new THREE.PlaneGeometry(aoWidth, aoLength);
    aoGeo.rotateX(-Math.PI / 2);
    const aoMat = new THREE.MeshBasicMaterial({
      map: this.contactShadowTex,
      transparent: true,
      opacity: isMotorcycle ? 0.64 : 0.78,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.contactShadowMesh = new THREE.Mesh(aoGeo, aoMat);
    this.contactShadowMesh.name = 'VehicleContactAO';
    this.contactShadowMesh.position.y = 0.028;
    this.contactShadowMesh.renderOrder = 2;
    this.root.add(this.contactShadowMesh);

    // Lightweight zero-shadow forward headlight cone (auto-activates inside dark tunnels & deep blue-hour twilight)
    this.headlightSpot = new THREE.SpotLight(0xfff4de, 0, 58, 0.54, 0.65, 1.4);
    this.headlightSpot.position.set(0, 0.78, -config.model.dimensions.length * 0.44);
    this.headlightSpot.castShadow = false;
    this.headlightSpot.visible = false;
    this.headlightTarget = new THREE.Object3D();
    this.headlightTarget.position.set(0, -0.55, -28);
    this.bodyGroup.add(this.headlightSpot, this.headlightTarget);
    this.headlightSpot.target = this.headlightTarget;

    this.physics = new VehiclePhysics(config);
    this.audio = new EngineAudio(config.audio);

    const hoodCfg = config.model.hoodCameraOffset ?? {
      x: 0,
      y: config.model.dimensions.height * 0.85,
      z: -config.model.dimensions.length * 0.08,
    };

    const state = this.physics.getState();
    this.renderPosition.copy(state.position);
    this.renderHeading = state.heading;
    this.cameraTarget = {
      position: this.renderPosition,
      quaternion: this.root.quaternion,
      heading: this.renderHeading,
      velocity: state.velocity,
      speedKmh: state.speedKmh,
      hoodOffset: new THREE.Vector3(hoodCfg.x, hoodCfg.y, hoodCfg.z),
      chaseDistance: config.model.chaseCameraOffset?.distance,
      chaseHeight: config.model.chaseCameraOffset?.height,
    };

    // Mount the simple box placeholder immediately so rendering never stalls or crashes
    this.mountPlaceholder();
    void this.loadExternalModel();
  }

  public unlockAudio(): void {
    this.audio.unlock();
  }

  public setAudioMuted(muted: boolean): void {
    this.audio.setMuted(muted);
  }

  public setAudioPaused(paused: boolean): void {
    this.audio.setPaused(paused);
  }

  public isAudioMuted(): boolean {
    return this.audio.isMuted();
  }

  public setAudioMasterVolume(vol: number): void {
    this.audio.setMasterVolume(vol);
  }

  public setPose(position: THREE.Vector3, heading: number): void {
    this.physics.reset(position, heading);
    const synced = this.physics.getState();
    this.renderPosition.copy(synced.position);
    this.renderHeading = heading;
    this.smoothedLeanAngle = 0;
    this.smoothedHeadlightBeam = 0;
    this.root.position.copy(this.renderPosition);
    this.root.rotation.set(0, heading, 0);
  }

  public setGroundSampler(sampler: GroundHeightSampler | null): void {
    this.physics.setGroundSampler(sampler);
  }

  /** Syncs ambient sunset/twilight factor (0 = bright day, 1 = dusk) for automatic vehicle headlights. */
  public setEnvironmentNightFactor(factor: number): void {
    this.environmentNightFactor = THREE.MathUtils.clamp(factor, 0, 1);
  }

  public shiftOrigin(dx: number, dy: number, dz: number): void {
    this.physics.shiftPosition(dx, dy, dz);
    this.renderPosition.x += dx;
    this.renderPosition.y += dy;
    this.renderPosition.z += dz;
    this.root.position.x += dx;
    this.root.position.y += dy;
    this.root.position.z += dz;
  }

  public getModelStatus(): ModelLoadStatus {
    return this.modelStatus;
  }

  public getAudioMode(): AudioPlaybackMode {
    return this.audio.getMode();
  }

  public getPhysicsState(): Readonly<VehiclePhysicsState> {
    return this.physics.getState();
  }

  public getCameraTarget(): Readonly<CameraTarget> {
    const state = this.physics.getState();
    this.cameraTarget.heading = this.renderHeading;
    this.cameraTarget.speedKmh = state.speedKmh;
    return this.cameraTarget;
  }

  /** Executes one deterministic physics substep. */
  public fixedUpdate(input: Readonly<InputState>, fixedDt: number): void {
    this.physics.step(input, fixedDt);
  }

  /** Syncs 3D visual transforms (alpha-interpolated for jitter-free 60/120 Hz motion), wheels, lights, and audio. */
  public update(dt: number, alpha = 1): void {
    const state = this.physics.getState();

    // Interpolate pose between previous and current fixed physics steps (eliminates 60 Hz vs 120 Hz stutter!)
    this.renderHeading = this.physics.copyInterpolatedPose(alpha, this.renderPosition);
    this.root.position.copy(this.renderPosition);
    this.root.rotation.set(0, this.renderHeading, 0);

    // Apply pitch (squat/dive) and either motorcycle inward lean or 4-wheel car roll
    const maxLeanDeg = this.config.physics.maxLeanAngleDeg;
    if (maxLeanDeg && maxLeanDeg > 0) {
      const maxLeanRad = THREE.MathUtils.degToRad(maxLeanDeg);
      // Drive lean angle from centripetal acceleration so high-speed sweepers reach full lean naturally
      const targetLean =
        state.speedKmh > 4
          ? THREE.MathUtils.clamp(Math.atan((state.yawRate * state.forwardSpeed) / 9.81), -maxLeanRad, maxLeanRad)
          : 0;
      const leanAlpha = 1 - Math.exp(-8.5 * dt);
      this.smoothedLeanAngle = THREE.MathUtils.lerp(this.smoothedLeanAngle, targetLean, leanAlpha);
      this.bodyGroup.rotation.set(
        state.roadPitchAngle + state.pitchAngle * 0.85,
        0,
        state.roadRollAngle + this.smoothedLeanAngle,
      );
    } else {
      this.bodyGroup.rotation.set(
        state.roadPitchAngle + state.pitchAngle,
        0,
        state.roadRollAngle + state.rollAngle,
      );
    }

    // Keep Contact AO flush with road terrain slope (independent of body lean/roll!)
    this.contactShadowMesh.rotation.set(state.roadPitchAngle, 0, state.roadRollAngle);

    // Animate mapped wheels (steering on front pivot, rolling spin on all 4)
    for (const wheel of this.mappedWheels) {
      if (wheel.steerPivot) {
        wheel.steerPivot.rotation.y = state.steerAngle;
      }
      wheel.spinNode.rotation.x = -state.wheelSpinAngle * wheel.spinDirection;
    }

    // Smoothly brighten taillight emissive intensity on brake or handbrake input
    if (this.taillightMaterials.length > 0) {
      const targetIntensity = state.isBraking
        ? TAILLIGHT_BRAKE_INTENSITY
        : TAILLIGHT_IDLE_INTENSITY;
      const alpha = 1 - Math.exp(-18 * dt);
      this.currentTaillightIntensity = THREE.MathUtils.lerp(
        this.currentTaillightIntensity,
        targetIntensity,
        alpha,
      );
      for (const mat of this.taillightMaterials) {
        mat.emissiveIntensity = this.currentTaillightIntensity;
      }
    }

    // Smoothly auto-illuminate emissive headlights at dusk/tunnel;
    // Keep dynamic SpotLight strictly for dark tunnels & deep twilight (> 0.86) so Sunset avoids extra global shader cost on iPad!
    const emissiveBeam = Math.max(this.environmentNightFactor, state.inTunnel ? 0.96 : 0.0);
    const spotDesired = state.inTunnel ? 0.98 : this.environmentNightFactor > 0.86 ? (this.environmentNightFactor - 0.86) / 0.14 : 0.0;
    this.smoothedHeadlightBeam = THREE.MathUtils.lerp(
      this.smoothedHeadlightBeam,
      spotDesired,
      1 - Math.exp(-7.5 * dt),
    );
    const beamActive = this.smoothedHeadlightBeam > 0.03;
    this.headlightSpot.visible = beamActive;
    if (beamActive) {
      this.headlightSpot.intensity = this.smoothedHeadlightBeam * 38;
    }
    if (this.headlightMaterials.length > 0) {
      const headEmissive =
        HEADLIGHT_EMISSIVE_INTENSITY + emissiveBeam * 2.8;
      for (const mat of this.headlightMaterials) {
        mat.emissiveIntensity = headEmissive;
      }
    }

    // Feed strictly decoupled telemetry to EngineAudio
    this.audioTelemetry.rpm = state.rpm;
    this.audioTelemetry.maxRpm = state.maxRpm;
    this.audioTelemetry.throttle = state.throttle;
    this.audioTelemetry.speed = state.speedKmh;
    this.audioTelemetry.gearChanged = this.physics.consumeGearChanged();
    this.audioTelemetry.isDrifting = state.isDrifting;
    this.audioTelemetry.driftAngle = state.driftAngle;

    this.audio.update(this.audioTelemetry, dt);
  }

  public dispose(): void {
    this.disposed = true;
    this.fetchAbortController?.abort();
    this.fetchAbortController = null;
    this.contactShadowMesh.geometry.dispose();
    if (this.contactShadowMesh.material instanceof THREE.Material) {
      this.contactShadowMesh.material.dispose();
    }
    this.contactShadowTex.dispose();
    this.headlightSpot.dispose();
    this.audio.dispose();
    this.clearCurrentVisual();
  }

  private async loadExternalModel(): Promise<void> {
    const { path, scale, rotationY, offsetY = 0 } = this.config.model;
    const abortController = new AbortController();
    this.fetchAbortController = abortController;

    try {
      const response = await fetch(path, { signal: abortController.signal });
      if (!response.ok) {
        this.setPlaceholderActive();
        return;
      }

      // Guard against Vite dev server returning index.html for missing files
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('text/html') || contentType.includes('application/json')) {
        this.setPlaceholderActive();
        return;
      }

      const arrayBuffer = await response.arrayBuffer();
      if (this.disposed || arrayBuffer.byteLength < 12) {
        this.setPlaceholderActive();
        return;
      }

      const loader = new GLTFLoader();
      const dracoLoader = new DRACOLoader();
      dracoLoader.setDecoderPath('/draco/');
      loader.setDRACOLoader(dracoLoader);
      let gltf;
      try {
        gltf = await loader.parseAsync(arrayBuffer, '');
      } finally {
        dracoLoader.dispose();
      }

      // Guard against async race if this Vehicle was disposed while parsing
      if (this.disposed) {
        this.disposeObjectTree(gltf.scene);
        return;
      }

      const modelRoot = gltf.scene;
      modelRoot.scale.setScalar(scale);
      modelRoot.rotation.y = rotationY;
      modelRoot.position.y = offsetY;

      const upgradedCache = new Map<string, THREE.Material>();
      const replacedStandardMats = new Set<THREE.Material>();

      modelRoot.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        child.castShadow = true;
        child.receiveShadow = true;

        const meshNameLower = child.name.toLowerCase();
        const upgradeMat = (mat: THREE.Material): THREE.Material => {
          if (!(mat instanceof THREE.MeshStandardMaterial)) return mat;

          const nameLower = mat.name ? mat.name.toLowerCase() : meshNameLower;
          const isGlass =
            (mat.transparent && mat.opacity < 0.92) ||
            /\b(glass|window|windshield|windscreen|visor|cockpit_glass)\b/.test(nameLower);
          const isWheelOrRubber = /\b(tire|tyre|rubber|wheel|brake|caliper|disc|rim|exhaust|carbon|grille|plastic|interior)\b/.test(
            nameLower,
          );
          const isLight = /\b(head|tail|brake|fog)?lights?\b|\blamp\b|\bled\b|\bdrl\b|\bturn_?signal\b/.test(
            nameLower,
          );
          const category = isLight ? 'light' : isGlass ? 'glass' : !isWheelOrRubber && mat.roughness < 0.55 ? 'paint' : 'matte';
          const cacheKey = `${mat.uuid}:${category}`;
          const cached = upgradedCache.get(cacheKey);
          if (cached) return cached;

          if (category === 'light') {
            mat.envMapIntensity = 0.85;
            upgradedCache.set(cacheKey, mat);
            return mat;
          }

          if (category === 'glass') {
            const physGlass = cloneToPhysicalMaterial(mat, {
              clearcoat: 1.0,
              clearcoatRoughness: 0.04,
              roughness: 0.06,
              metalness: 0.1,
              envMapIntensity: 1.08,
            });
            // Subtle dark automotive tint keeps glass crisp & grounded instead of washing out white
            physGlass.color.multiplyScalar(0.32);
            physGlass.transparent = true;
            physGlass.opacity = Math.max(mat.opacity, 0.72);
            upgradedCache.set(cacheKey, physGlass);
            replacedStandardMats.add(mat);
            return physGlass;
          }

          if (category === 'paint') {
            // Automotive Clearcoat Paint: glossy sky/mountain reflections without HDR roof fireball blowouts!
            const physPaint = cloneToPhysicalMaterial(mat, {
              clearcoat: 0.92,
              clearcoatRoughness: 0.08,
              roughness: Math.max(mat.roughness, 0.22),
              metalness: Math.min(Math.max(mat.metalness, 0.14), 0.72),
              envMapIntensity: 0.84,
            });
            upgradedCache.set(cacheKey, physPaint);
            replacedStandardMats.add(mat);
            return physPaint;
          }

          // Matte rubber, tires, trim & interior plastics stay grounded
          mat.envMapIntensity = mat.roughness < 0.45 ? 0.72 : 0.42;
          upgradedCache.set(cacheKey, mat);
          return mat;
        };

        if (Array.isArray(child.material)) {
          child.material = child.material.map(upgradeMat);
        } else {
          child.material = upgradeMat(child.material);
        }
      });

      if (replacedStandardMats.size > 0) {
        const stillUsed = new Set<THREE.Material>();
        modelRoot.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) stillUsed.add(m);
          }
        });
        for (const oldMat of replacedStandardMats) {
          if (!stillUsed.has(oldMat)) oldMat.dispose();
        }
      }

      this.clearCurrentVisual();
      this.visualRoot = modelRoot;
      this.bodyGroup.add(modelRoot);

      this.mappedWheels = this.mapModelWheels(modelRoot);
      this.mapModelLights(modelRoot);
      this.modelStatus = 'glb';
    } catch {
      this.setPlaceholderActive();
    }
  }

  private setPlaceholderActive(): void {
    if (!this.disposed) {
      this.modelStatus = 'placeholder';
    }
  }

  /**
   * Auto-maps front and rear wheel nodes by name from VehicleConfig.model.wheels.
   * Front wheels are wrapped in an in-place pivot group so steering yaw and
   * rolling pitch remain completely decoupled.
   */
  private mapModelWheels(modelRoot: THREE.Object3D): MappedWheel[] {
    const wheelNames = this.config.model.wheels;
    const entries: Array<{ name: string; steerable: boolean }> = [
      { name: wheelNames.fl, steerable: true },
      { name: wheelNames.fr, steerable: true },
      { name: wheelNames.rl, steerable: false },
      { name: wheelNames.rr, steerable: false },
    ];

    const mapped: MappedWheel[] = [];
    const seenNodes = new Set<THREE.Object3D>();

    for (const entry of entries) {
      const node = this.findNodeByName(modelRoot, entry.name);
      if (!node || seenNodes.has(node)) continue;
      seenNodes.add(node);

      if (entry.steerable && node.parent) {
        const pivot = new THREE.Group();
        pivot.name = `${node.name}_SteerPivot`;
        pivot.position.copy(node.position);
        pivot.quaternion.copy(node.quaternion);
        pivot.scale.copy(node.scale);

        const parent = node.parent;
        parent.add(pivot);

        node.position.set(0, 0, 0);
        node.quaternion.identity();
        node.scale.set(1, 1, 1);
        pivot.add(node);

        mapped.push({
          spinNode: node,
          steerPivot: pivot,
          spinDirection: 1,
        });
      } else {
        mapped.push({
          spinNode: node,
          spinDirection: 1,
        });
      }
    }

    return mapped;
  }

  /**
   * Maps optional headlight and taillight nodes from `VehicleConfig.lights`,
   * cloning materials so emissive intensity changes remain isolated and trigger
   * selective HDR bloom cleanly.
   */
  private mapModelLights(modelRoot: THREE.Object3D): void {
    this.headlightMaterials = [];
    this.taillightMaterials = [];

    const lights = this.config.lights;
    if (!lights) return;

    if (lights.headlights) {
      this.headlightMaterials = this.collectEmissiveMaterials(
        modelRoot,
        lights.headlights,
        0xfff4e0,
        HEADLIGHT_EMISSIVE_INTENSITY,
      );
    }

    if (lights.taillights) {
      this.taillightMaterials = this.collectEmissiveMaterials(
        modelRoot,
        lights.taillights,
        0xff1820,
        TAILLIGHT_IDLE_INTENSITY,
      );
    }
  }

  private collectEmissiveMaterials(
    modelRoot: THREE.Object3D,
    names: readonly string[],
    fallbackColorHex: number,
    initialIntensity: number,
  ): THREE.MeshStandardMaterial[] {
    const collected: THREE.MeshStandardMaterial[] = [];
    const seen = new Set<THREE.MeshStandardMaterial>();
    const replacedOriginals = new Set<THREE.Material>();

    for (const name of names) {
      const node = this.findNodeByName(modelRoot, name);
      if (!node) continue;

      node.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;

        const prepareMaterial = (mat: THREE.Material): THREE.Material => {
          if (mat instanceof THREE.MeshStandardMaterial) {
            // Clone so light emissive updates never leak onto shared body materials
            const cloned = mat.clone();
            replacedOriginals.add(mat);
            if (cloned.emissive.getHex() === 0x000000) {
              cloned.emissive.setHex(fallbackColorHex);
            }
            cloned.emissiveIntensity = initialIntensity;
            cloned.toneMapped = false;
            if (!seen.has(cloned)) {
              seen.add(cloned);
              collected.push(cloned);
            }
            return cloned;
          }
          return mat;
        };

        if (Array.isArray(child.material)) {
          child.material = child.material.map(prepareMaterial);
        } else {
          child.material = prepareMaterial(child.material);
        }
      });
    }

    // Dispose any replaced original material that is no longer referenced by other meshes
    if (replacedOriginals.size > 0) {
      const stillReferenced = new Set<THREE.Material>();
      modelRoot.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m) stillReferenced.add(m);
          }
        }
      });
      for (const orig of replacedOriginals) {
        if (!stillReferenced.has(orig)) {
          orig.dispose();
        }
      }
    }

    return collected;
  }

  private findNodeByName(root: THREE.Object3D, targetName: string): THREE.Object3D | null {
    const exact = root.getObjectByName(targetName);
    if (exact) return exact;

    const lower = targetName.toLowerCase();
    let found: THREE.Object3D | null = null;
    root.traverse((child) => {
      if (!found && child.name.toLowerCase() === lower) {
        found = child;
      }
    });
    return found;
  }

  /**
   * Minimal fallback placeholder when no external `.glb` file is present:
   * a single simple box chassis with 4 simple cylinder wheels sized from config.
   */
  private mountPlaceholder(): void {
    this.clearCurrentVisual();

    const { dimensions, wheelRadius } = this.config.model;
    const placeholderGroup = new THREE.Group();
    placeholderGroup.name = 'PlaceholderVehicle';

    const bodyHeight = dimensions.height * 0.65;
    const groundClearance = Math.max(wheelRadius * 0.65, 0.2);

    const chassisGeo = new THREE.BoxGeometry(dimensions.width, bodyHeight, dimensions.length);
    const chassisMat = new THREE.MeshStandardMaterial({
      color: 0xd8dce4,
      roughness: 0.42,
      metalness: 0.2,
    });
    const chassisMesh = new THREE.Mesh(chassisGeo, chassisMat);
    chassisMesh.position.y = groundClearance + bodyHeight * 0.5;
    chassisMesh.castShadow = true;
    chassisMesh.receiveShadow = true;
    placeholderGroup.add(chassisMesh);

    const wheelWidth = 0.24;
    const wheelGeo = new THREE.CylinderGeometry(wheelRadius, wheelRadius, wheelWidth, 16);
    wheelGeo.rotateZ(Math.PI / 2);
    const wheelMat = new THREE.MeshStandardMaterial({
      color: 0x1b1d22,
      roughness: 0.85,
      metalness: 0.08,
    });

    const halfTrack = dimensions.width * 0.5 - wheelWidth * 0.35;
    const halfWheelbase = this.config.physics.wheelbase * 0.5;

    const wheelSpecs: Array<{ x: number; z: number; steerable: boolean; name: string }> = [
      { x: -halfTrack, z: -halfWheelbase, steerable: true, name: 'Placeholder_FL' },
      { x: halfTrack, z: -halfWheelbase, steerable: true, name: 'Placeholder_FR' },
      { x: -halfTrack, z: halfWheelbase, steerable: false, name: 'Placeholder_RL' },
      { x: halfTrack, z: halfWheelbase, steerable: false, name: 'Placeholder_RR' },
    ];

    const mapped: MappedWheel[] = [];

    for (const spec of wheelSpecs) {
      const wheelMesh = new THREE.Mesh(wheelGeo, wheelMat);
      wheelMesh.name = spec.name;
      wheelMesh.castShadow = true;
      wheelMesh.receiveShadow = true;

      if (spec.steerable) {
        const pivot = new THREE.Group();
        pivot.position.set(spec.x, wheelRadius, spec.z);
        pivot.add(wheelMesh);
        placeholderGroup.add(pivot);
        mapped.push({
          spinNode: wheelMesh,
          steerPivot: pivot,
          spinDirection: 1,
        });
      } else {
        wheelMesh.position.set(spec.x, wheelRadius, spec.z);
        placeholderGroup.add(wheelMesh);
        mapped.push({
          spinNode: wheelMesh,
          spinDirection: 1,
        });
      }
    }

    this.visualRoot = placeholderGroup;
    this.bodyGroup.add(placeholderGroup);
    this.mappedWheels = mapped;
  }

  private clearCurrentVisual(): void {
    if (!this.visualRoot) return;

    this.bodyGroup.remove(this.visualRoot);
    this.disposeObjectTree(this.visualRoot);

    this.visualRoot = null;
    this.mappedWheels = [];
    this.headlightMaterials = [];
    this.taillightMaterials = [];
  }

  /**
   * Deeply disposes all Geometries, Materials, and embedded Textures inside an Object3D tree
   * so vehicle switching never leaks GPU memory.
   */
  private disposeObjectTree(root: THREE.Object3D): void {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();

    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        geometries.add(obj.geometry);
        const matList = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of matList) {
          if (!mat) continue;
          materials.add(mat);
          for (const value of Object.values(mat)) {
            if (value instanceof THREE.Texture) {
              textures.add(value);
            }
          }
        }
      }
    });

    for (const tex of textures) tex.dispose();
    for (const mat of materials) mat.dispose();
    for (const geo of geometries) geo.dispose();
  }
}

/** Promotes a loaded glTF MeshStandardMaterial to automotive Clearcoat MeshPhysicalMaterial (preserving all maps). */
function cloneToPhysicalMaterial(
  src: THREE.MeshStandardMaterial,
  overrides: {
    clearcoat: number;
    clearcoatRoughness: number;
    roughness: number;
    metalness: number;
    envMapIntensity: number;
  },
): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    name: src.name,
    color: src.color.clone(),
    map: src.map,
    normalMap: src.normalMap,
    normalScale: src.normalScale.clone(),
    roughnessMap: src.roughnessMap,
    metalnessMap: src.metalnessMap,
    aoMap: src.aoMap,
    aoMapIntensity: src.aoMapIntensity,
    emissive: src.emissive.clone(),
    emissiveMap: src.emissiveMap,
    emissiveIntensity: src.emissiveIntensity,
    alphaMap: src.alphaMap,
    transparent: src.transparent,
    opacity: src.opacity,
    alphaTest: src.alphaTest,
    alphaHash: src.alphaHash,
    depthWrite: src.depthWrite,
    depthTest: src.depthTest,
    blending: src.blending,
    toneMapped: src.toneMapped,
    envMap: src.envMap,
    side: src.side,
    vertexColors: src.vertexColors,
    flatShading: src.flatShading,
    roughness: overrides.roughness,
    metalness: overrides.metalness,
    clearcoat: overrides.clearcoat,
    clearcoatRoughness: overrides.clearcoatRoughness,
    envMapIntensity: overrides.envMapIntensity,
  });
}

/** Generates a soft grounded Contact AO shadow texture tailored for 4-wheel cars or 2-wheel motorcycles. */
function createContactAoTexture(isMotorcycle: boolean): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.translate(size * 0.5, size * 0.5);
    ctx.scale(isMotorcycle ? 0.56 : 0.92, 1.0);

    // Outer ambient skirt softening cleanly into road/grass
    const outer = ctx.createRadialGradient(0, 0, size * 0.14, 0, 0, size * 0.48);
    outer.addColorStop(0, 'rgba(4, 6, 10, 0.90)');
    outer.addColorStop(0.55, 'rgba(4, 6, 10, 0.56)');
    outer.addColorStop(0.82, 'rgba(4, 6, 10, 0.18)');
    outer.addColorStop(1, 'rgba(4, 6, 10, 0)');
    ctx.fillStyle = outer;
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.48, 0, Math.PI * 2);
    ctx.fill();

    // Extra deep chassis/tire contact core
    const core = ctx.createRadialGradient(0, 0, 4, 0, 0, size * 0.30);
    core.addColorStop(0, 'rgba(0, 0, 0, 0.65)');
    core.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.30, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
