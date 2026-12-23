import * as THREE from 'three';
import type { FreeCamInputState } from './Input';

export type CameraMode = 'chase' | 'hood' | 'orbit';
export type LobbySceneId = 'showcase' | 'garage' | 'roundabout' | 'beachfront';

export const LOBBY_SCENE_ORDER: readonly LobbySceneId[] = [
  'showcase',
  'garage',
  'roundabout',
  'beachfront',
];

export interface CameraTarget {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  heading: number;
  velocity: THREE.Vector3;
  speedKmh: number;
  hoodOffset: THREE.Vector3;
  chaseDistance?: number;
  chaseHeight?: number;
}

const CAMERA_MODES: readonly CameraMode[] = ['chase', 'hood', 'orbit'];

// Hero-framed Chase Camera constants for passenger cars (motorcycles override via `target.chaseDistance/chaseHeight`)
// Anchored in vehicle local polar frame = zero speed lag; verified well below Alpine Pass 10.50m tunnel crown
const CHASE_BASE_DISTANCE = 6.1;
const CHASE_HIGH_SPEED_DISTANCE = 6.3;
const CHASE_BASE_HEIGHT = 2.12;
const CHASE_HIGH_SPEED_HEIGHT = 1.98;
const CHASE_BASE_FOV = 60;
const CHASE_MAX_FOV = 74;
const CHASE_LOOK_AHEAD = 3.2;
const CHASE_LOOK_HEIGHT = 0.96;

// Real OSM Bangsaen Roundabout center (`bangsaen.json`) + seaward framing offset for Maps lobby aerial sweep
const BANGSAEN_ROUNDABOUT_FALLBACK_X = 130.27;
const BANGSAEN_ROUNDABOUT_FALLBACK_Z = -69.97;
const ROUNDABOUT_LOBBY_BEACH_OFFSET_X = -16;
const ROUNDABOUT_LOBBY_BEACH_OFFSET_Z = -6;

// Hood, Orbit & Admin Free-Cam constants
const HOOD_BASE_FOV = 65;
const HOOD_MAX_FOV = 78;
const ORBIT_FOV = 54;
const ADMIN_FOV = 62;
const MAX_SPEED_REF_KMH = 240;

const ADMIN_DEFAULT_SPEED = 65;
const ADMIN_MIN_SPEED = 12;
const ADMIN_MAX_SPEED = 450;
const ADMIN_BOOST_MULTIPLIER = 3.2;

// Real-time Title Screen cinematic showcase constants
const TITLE_FOV = 44;
const TITLE_ORBIT_DISTANCE = 6.2;
const TITLE_ORBIT_HEIGHT = 1.65;
const TITLE_TRANSITION_DURATION_SEC = 1.15;

// Free-look & Auto-Recenter tuning (modern driving-game feel)
const MOUSE_SENSITIVITY_X = 0.0026;
const MOUSE_SENSITIVITY_Y = 0.0022;
const AUTO_RECENTER_DELAY_SEC = 1.35;
const AUTO_RECENTER_MIN_SPEED_KMH = 6.0;
const AUTO_RECENTER_RAMP_SEC = 0.45;

/**
 * Modern driving-game camera controller:
 * - Chase mode anchored directly to vehicle coordinates (eliminates high-speed
 *   world-space lerp lag) with bounded acceleration spring, subtle high-speed crouch,
 *   drift-aware yaw trailing, dynamic FOV, and subtle aerodynamic micro-shake.
 * - Pointer Lock ("NO CURSOR") free-look around the car with natural driving-aware
 *   auto-recenter after a grace delay (stays put when parked to admire the vehicle).
 * - Toggleable Hood and Orbit views via C key.
 */
export class Camera {
  public readonly camera: THREE.PerspectiveCamera;

  private modeIndex = 0;
  private readonly domElement: HTMLElement;

  // Chase dynamic state (local-frame damped, zero world-space trailing lag)
  private initialized = false;
  private followYaw = 0;
  private prevForwardSpeed = 0;
  private smoothedLonAccel = 0;
  private accelSpringOffset = 0;
  private lateralShiftOffset = 0;
  private smoothedGroundY = 0;
  private hasSmoothedGroundY = false;
  private shakeClock = 0;
  private smoothedShakeAmp = 0;

  // Free-look offset applied smoothly on top of Chase / Hood views
  private freeLookYaw = 0;
  private freeLookPitch = 0;
  private timeSinceMouseMove = AUTO_RECENTER_DELAY_SEC + 1;
  private pointerLocked = false;

  // Orbit camera state
  private orbitYaw = Math.PI * 0.22;
  private orbitPitch = 0.24;
  private orbitDistance = 5.8;
  private isDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private activePointerId: number | null = null;

  // Admin Free-Cam flight state
  private adminMode = false;
  private readonly adminPos = new THREE.Vector3(0, 12, 16);
  private adminYaw = 0;
  private adminPitch = -0.22;
  private adminFlySpeed = ADMIN_DEFAULT_SPEED;

  // Real-time Title / Multi-Scene Lobby showcase & smooth transition to Chase Cam
  private titleShowcaseActive = false;
  private lobbyScene: LobbySceneId = 'showcase';
  private lobbyInitialized = false;
  private garageOrbitYaw = -0.68;
  private garageOrbitPitch = 0.22;
  private garageZoomFactor = 1.0;
  private garageIdleSeconds = 0;
  private titleClock = 0;
  private transitionElapsed = 0;
  private transitionActive = false;
  private readonly transitionStartPos = new THREE.Vector3();
  private readonly transitionStartLook = new THREE.Vector3();
  private transitionStartFov = TITLE_FOV;
  private readonly currentLookAt = new THREE.Vector3();

  // Reusable scratch vectors to avoid per-frame GC allocations
  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredLookAt = new THREE.Vector3();
  private readonly forwardVec = new THREE.Vector3();
  private readonly rightVec = new THREE.Vector3();
  private readonly worldHoodOffset = new THREE.Vector3();
  private readonly scratchEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(domElement: HTMLElement) {
    this.domElement = domElement;
    const width = domElement.clientWidth || window.innerWidth;
    const height = Math.max(1, domElement.clientHeight || window.innerHeight);

    this.camera = new THREE.PerspectiveCamera(CHASE_BASE_FOV, width / height, 0.25, 12000);
    this.camera.layers.enable(1); // Layer 1 renders near micro-foliage & boulders (skipped by Water mirror pass)
    this.camera.position.set(0, CHASE_BASE_HEIGHT, CHASE_BASE_DISTANCE);

    this.domElement.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerCancel);
    window.addEventListener('blur', this.handlePointerCancel);
    this.domElement.addEventListener('wheel', this.handleWheel, { passive: true });
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
    document.addEventListener('pointerlockerror', this.handlePointerLockChange);
  }

  public getMode(): CameraMode {
    return CAMERA_MODES[this.modeIndex];
  }

  public snapToHeading(heading: number): void {
    this.followYaw = heading;
    this.freeLookYaw = 0;
    this.freeLookPitch = 0;
    this.prevForwardSpeed = 0;
    this.smoothedLonAccel = 0;
    this.accelSpringOffset = 0;
    this.lateralShiftOffset = 0;
    this.smoothedShakeAmp = 0;
    this.transitionActive = false;
    this.hasSmoothedGroundY = false;
    this.lobbyInitialized = false;
  }

  public isTitleShowcase(): boolean {
    return this.titleShowcaseActive;
  }

  public isTransitioning(): boolean {
    return this.transitionActive;
  }

  /** Enables or disables the real-time Multi-Scene Lobby cinematic camera. */
  public setTitleShowcase(enabled: boolean): void {
    this.titleShowcaseActive = enabled;
    this.transitionActive = false;
    if (enabled) {
      this.adminMode = false;
      this.isDragging = false;
      this.exitPointerLock();
      this.freeLookYaw = 0;
      this.freeLookPitch = 0;
      this.lobbyInitialized = false;
    }
  }

  public getLobbyScene(): LobbySceneId {
    return this.lobbyScene;
  }

  /** Atomically shifts all camera vectors during Floating Origin rebasing with zero visual pop. */
  public shiftOrigin(dx: number, dy: number, dz: number): void {
    this.camera.position.x += dx;
    this.camera.position.y += dy;
    this.camera.position.z += dz;
    this.currentLookAt.x += dx;
    this.currentLookAt.y += dy;
    this.currentLookAt.z += dz;
    this.transitionStartPos.x += dx;
    this.transitionStartPos.y += dy;
    this.transitionStartPos.z += dz;
    this.transitionStartLook.x += dx;
    this.transitionStartLook.y += dy;
    this.transitionStartLook.z += dz;
    this.adminPos.x += dx;
    this.adminPos.y += dy;
    this.adminPos.z += dz;
    if (this.hasSmoothedGroundY) {
      this.smoothedGroundY += dy;
    }
  }

  public setLobbyScene(sceneId: LobbySceneId): void {
    if (this.lobbyScene === sceneId) return;
    this.lobbyScene = sceneId;
    this.isDragging = false;
    if (sceneId === 'garage') {
      this.garageIdleSeconds = 0;
    }
  }

  /**
   * Smoothly transitions from the live Multi-Scene Lobby camera into Chase Cam behind the car.
   */
  public transitionFromTitleToChase(heading: number): void {
    this.titleShowcaseActive = false;
    this.adminMode = false;
    this.modeIndex = 0; // Ensure Chase Cam on PLAY
    this.followYaw = heading;
    this.freeLookYaw = 0;
    this.freeLookPitch = 0;

    this.transitionStartPos.copy(this.camera.position);
    this.transitionStartLook.copy(this.currentLookAt);
    this.transitionStartFov = this.camera.fov;
    this.transitionElapsed = 0;
    this.transitionActive = true;
  }

  /**
   * Drives the live 3D Multi-Scene Lobby camera with smooth transitions across 4 scenes:
   * - `showcase`   (HOME): Low-angle hero shot framing the vehicle before Bangsaen Roundabout
   * - `garage`     (GARAGE): Close-up 360° interactive drag-orbit + wheel-zoom showroom around the vehicle
   * - `roundabout` (MAPS): Elevated aerial sweep over Bangsaen Roundabout, beach plaza & Wonnapha curve
   * - `beachfront` (BEACH): Scenic low coastal glide along Wonnapha pavers, granite rocks & sea horizon
   */
  public updateTitleShowcase(
    target: CameraTarget,
    landmarkPos: THREE.Vector3 | null,
    dt: number,
    alpinePoses?: {
      showcaseLookAt: THREE.Vector3;
      overviewCenter: THREE.Vector3;
      hairpinStart: THREE.Vector3;
      hairpinLookAt: THREE.Vector3;
    } | null,
  ): void {
    const safeDt = Math.min(Math.max(dt, 1e-4), 0.05);
    this.titleClock += safeDt;

    let desiredFov = TITLE_FOV;
    const isCompactBike = (target.chaseDistance ?? CHASE_BASE_DISTANCE) < 4.0;

    if (this.lobbyScene === 'garage') {
      // Gentle slow showroom rotation when the player is not actively dragging
      if (!this.isDragging) {
        this.garageIdleSeconds += safeDt;
        if (this.garageIdleSeconds > 1.2) {
          this.garageOrbitYaw = this.wrapAngle(this.garageOrbitYaw + safeDt * 0.2);
        }
      }

      const baseDist = (isCompactBike ? 3.15 : 5.85) * this.garageZoomFactor;
      const pitch = THREE.MathUtils.clamp(this.garageOrbitPitch, 0.06, 0.92);
      const horiz = Math.cos(pitch) * baseDist;
      const height = (isCompactBike ? 0.62 : 0.88) + Math.sin(pitch) * baseDist;

      this.desiredPos.set(
        target.position.x + Math.sin(this.garageOrbitYaw) * horiz,
        target.position.y + height,
        target.position.z + Math.cos(this.garageOrbitYaw) * horiz,
      );

      // Center the 3D vehicle heroically in the open viewport, slightly raised above the bottom rail
      this.desiredLookAt.set(
        target.position.x,
        target.position.y + (isCompactBike ? 0.52 : 0.42),
        target.position.z,
      );
      desiredFov = 42;
    } else if (this.lobbyScene === 'roundabout') {
      if (alpinePoses) {
        // High scenic aerial sweep framing Turquoise Oeschinensee Lake, Chalet Village & 1,350m Snow Massif
        const c = alpinePoses.overviewCenter;
        const orbitAngle = 0.18 + Math.sin(this.titleClock * 0.09) * 0.32;
        const radius = 520;
        const height = c.y + 165 + Math.sin(this.titleClock * 0.13) * 14;

        this.desiredPos.set(
          c.x + Math.sin(orbitAngle) * radius,
          height,
          c.z + Math.cos(orbitAngle) * radius,
        );
        this.desiredLookAt.set(c.x - 35, c.y - 22, c.z - 85);
        desiredFov = 52;
      } else {
        // Wide elevated aerial sweep centered over Bangsaen Roundabout & beachfront plazas
        const baseCenterX = landmarkPos ? landmarkPos.x : BANGSAEN_ROUNDABOUT_FALLBACK_X;
        const baseCenterZ = landmarkPos ? landmarkPos.z : BANGSAEN_ROUNDABOUT_FALLBACK_Z;
        const centerX = baseCenterX + ROUNDABOUT_LOBBY_BEACH_OFFSET_X;
        const centerZ = baseCenterZ + ROUNDABOUT_LOBBY_BEACH_OFFSET_Z;
        const orbitAngle = -0.65 + Math.sin(this.titleClock * 0.14) * 0.42;
        const radius = 86;
        const height = 48 + Math.sin(this.titleClock * 0.19) * 4.5;

        this.desiredPos.set(
          centerX + Math.sin(orbitAngle) * radius,
          height,
          centerZ + Math.cos(orbitAngle) * radius,
        );
        this.desiredLookAt.set(centerX + 4, 1.5, centerZ + 8);
        desiredFov = 48;
      }
    } else if (this.lobbyScene === 'beachfront') {
      if (alpinePoses) {
        // Dramatic slow glide overlooking Furka-style hairpin curve & alpine snow peaks
        const glide = Math.sin(this.titleClock * 0.16);
        this.desiredPos.set(
          alpinePoses.hairpinStart.x + glide * 24,
          alpinePoses.hairpinStart.y + Math.sin(this.titleClock * 0.21) * 4,
          alpinePoses.hairpinStart.z + glide * 16,
        );
        this.desiredLookAt.copy(alpinePoses.hairpinLookAt);
        desiredFov = 48;
      } else {
        // Scenic coastal pan gliding smoothly along Wonnapha beachfront pavers, rocks & ocean
        const glide = Math.sin(this.titleClock * 0.15);
        const baseX = 165 + glide * 34;
        const baseZ = 82 + glide * 50;
        this.desiredPos.set(baseX - 18, 9.5 + Math.sin(this.titleClock * 0.22) * 1.4, baseZ - 14);
        this.desiredLookAt.set(baseX + 26, 2.2, baseZ + 44);
        desiredFov = 46;
      }
    } else {
      // Default `showcase` (HOME): hero vehicle with iconic map backdrop behind
      let baseYaw = target.heading + Math.PI * 0.72;
      const focusLandmark = alpinePoses ? alpinePoses.showcaseLookAt : landmarkPos;
      if (focusLandmark) {
        const awayX = target.position.x - focusLandmark.x;
        const awayZ = target.position.z - focusLandmark.z;
        if (awayX * awayX + awayZ * awayZ > 4) {
          baseYaw = Math.atan2(awayX, awayZ) - 0.34;
        }
      }

      const sweepAngle = baseYaw + Math.sin(this.titleClock * 0.22) * 0.28;
      const orbitDist = isCompactBike ? 4.35 : TITLE_ORBIT_DISTANCE;
      const height = (isCompactBike ? 1.32 : TITLE_ORBIT_HEIGHT) + Math.sin(this.titleClock * 0.16) * 0.2;

      this.desiredPos.set(
        target.position.x + Math.sin(sweepAngle) * orbitDist,
        target.position.y + height,
        target.position.z + Math.cos(sweepAngle) * orbitDist,
      );

      const toCarX = target.position.x - this.desiredPos.x;
      const toCarZ = target.position.z - this.desiredPos.z;
      const toCarLen = Math.hypot(toCarX, toCarZ) || 1;
      const camLeftX = toCarZ / toCarLen;
      const camLeftZ = -toCarX / toCarLen;

      this.desiredLookAt.set(
        target.position.x + camLeftX * (isCompactBike ? 0.8 : 1.15),
        target.position.y + (isCompactBike ? 0.75 : 1.05),
        target.position.z + camLeftZ * (isCompactBike ? 0.8 : 1.15),
      );

      if (focusLandmark) {
        this.desiredLookAt.lerp(
          this.forwardVec.set(focusLandmark.x, alpinePoses ? focusLandmark.y : 3.2, focusLandmark.z),
          alpinePoses ? 0.16 : 0.1,
        );
      }
      desiredFov = TITLE_FOV;
    }

    if (!this.lobbyInitialized) {
      this.camera.position.copy(this.desiredPos);
      this.currentLookAt.copy(this.desiredLookAt);
      this.camera.fov = desiredFov;
      this.camera.updateProjectionMatrix();
      this.lobbyInitialized = true;
    } else {
      // Silky damped transition across scenes; crisp responsiveness while manually dragging Garage orbit
      const rate = this.lobbyScene === 'garage' && this.isDragging ? 14.0 : 3.6;
      const alpha = 1 - Math.exp(-rate * safeDt);
      this.camera.position.lerp(this.desiredPos, alpha);
      this.currentLookAt.lerp(this.desiredLookAt, alpha);

      if (Math.abs(this.camera.fov - desiredFov) > 0.01) {
        this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, desiredFov, alpha);
        this.camera.updateProjectionMatrix();
      }
    }

    this.camera.lookAt(this.currentLookAt);
  }

  public isAdminMode(): boolean {
    return this.adminMode;
  }

  public getAdminFlySpeed(): number {
    return this.adminFlySpeed;
  }

  public getAdminHeading(): number {
    return this.adminYaw;
  }

  public setAdminMode(enabled: boolean): void {
    if (this.adminMode === enabled) return;
    this.adminMode = enabled;
    this.isDragging = false;

    if (enabled) {
      // Detach seamlessly from the exact current camera position & orientation
      this.adminPos.copy(this.camera.position);
      this.adminPos.y = Math.max(this.adminPos.y, 2.0);
      this.scratchEuler.setFromQuaternion(this.camera.quaternion, 'YXZ');
      this.adminYaw = this.scratchEuler.y;
      this.adminPitch = THREE.MathUtils.clamp(this.scratchEuler.x, -1.48, 1.48);
    }
  }

  public toggleAdminMode(): boolean {
    this.setAdminMode(!this.adminMode);
    return this.adminMode;
  }

  /** Moves the Admin Free-Cam cleanly above a teleported world position. */
  public teleportAdminNear(position: THREE.Vector3, heading: number): void {
    const sin = Math.sin(heading);
    const cos = Math.cos(heading);
    this.adminPos.set(position.x + sin * 14, Math.max(position.y + 8, 8), position.z + cos * 14);
    this.adminYaw = heading;
    this.adminPitch = -0.35;
  }

  /** Positions Admin Free-Cam deterministically (used for Before/After aerial QA). */
  public setAdminPose(x: number, y: number, z: number, yaw: number, pitch: number): void {
    this.setAdminMode(true);
    this.adminPos.set(x, y, z);
    this.adminYaw = yaw;
    this.adminPitch = THREE.MathUtils.clamp(pitch, -1.48, 1.48);
    this.scratchEuler.set(this.adminPitch, this.adminYaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(this.scratchEuler);
    this.camera.position.copy(this.adminPos);
  }

  /** Updates 6-DOF Admin Free-Cam flight (independent of vehicle physics). */
  public updateAdminFreeCam(input: Readonly<FreeCamInputState>, dt: number): void {
    const safeDt = Math.min(Math.max(dt, 1e-4), 0.05);

    this.scratchEuler.set(this.adminPitch, this.adminYaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(this.scratchEuler);

    // Local forward (-Z) and right (+X) rotated by full 3D camera orientation
    this.forwardVec.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    this.rightVec.set(1, 0, 0).applyQuaternion(this.camera.quaternion);

    const speed = this.adminFlySpeed * (input.boost ? ADMIN_BOOST_MULTIPLIER : 1);
    const step = speed * safeDt;

    if (input.forward !== 0) {
      this.adminPos.addScaledVector(this.forwardVec, input.forward * step);
    }
    if (input.right !== 0) {
      this.adminPos.addScaledVector(this.rightVec, input.right * step);
    }
    if (input.vertical !== 0) {
      this.adminPos.y += input.vertical * step;
    }

    // Keep camera above ground/ocean surface and within sensible sky ceiling
    this.adminPos.y = THREE.MathUtils.clamp(this.adminPos.y, 1.2, 1600);
    this.camera.position.copy(this.adminPos);

    const fovLerp = 1 - Math.exp(-7.5 * safeDt);
    const nextFov = THREE.MathUtils.lerp(this.camera.fov, ADMIN_FOV, fovLerp);
    if (Math.abs(nextFov - this.camera.fov) > 0.01) {
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }
  }

  public toggleMode(): CameraMode {
    this.modeIndex = (this.modeIndex + 1) % CAMERA_MODES.length;
    // Reset free-look offsets cleanly when switching camera perspectives
    this.freeLookYaw = 0;
    this.freeLookPitch = 0;
    return this.getMode();
  }

  public isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  public requestPointerLock(): void {
    if (document.pointerLockElement === this.domElement) return;
    try {
      const result = this.domElement.requestPointerLock() as unknown as Promise<void> | undefined;
      if (result && typeof result.catch === 'function') {
        result.catch(() => {
          // Ignore browser rejection if lock was cancelled immediately
        });
      }
    } catch {
      // Ignore unsupported pointer lock errors
    }
  }

  public exitPointerLock(): void {
    if (document.pointerLockElement === this.domElement) {
      document.exitPointerLock();
    }
  }

  public togglePointerLock(): void {
    if (this.pointerLocked) {
      this.exitPointerLock();
    } else {
      this.requestPointerLock();
    }
  }

  public resize(width: number, height: number): void {
    if (height <= 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  public update(target: CameraTarget, dt: number): void {
    const safeDt = Math.min(Math.max(dt, 1e-4), 0.05);
    const mode = this.getMode();
    const speedRatio = THREE.MathUtils.clamp(target.speedKmh / MAX_SPEED_REF_KMH, 0, 1);

    if (!this.initialized) {
      this.followYaw = target.heading;
      this.prevForwardSpeed = 0;
      this.initialized = true;
    }

    // Advance idle timer for free-look auto-recentering
    this.timeSinceMouseMove += safeDt;

    let targetFov = CHASE_BASE_FOV;

    if (mode === 'chase') {
      this.updateChase(target, safeDt, speedRatio);
      // Smooth progressive FOV curve for strong peripheral sense of speed without shrinking the car
      const fovCurve = Math.pow(speedRatio, 1.15);
      targetFov = THREE.MathUtils.lerp(CHASE_BASE_FOV, CHASE_MAX_FOV, fovCurve);
    } else if (mode === 'hood') {
      this.updateHood(target, safeDt);
      targetFov = THREE.MathUtils.lerp(HOOD_BASE_FOV, HOOD_MAX_FOV, speedRatio);
    } else {
      this.updateOrbit(target);
      targetFov = ORBIT_FOV;
    }

    // Smooth cubic ease-in-out swoop from Title Screen camera into Chase Cam on PLAY
    if (this.transitionActive) {
      this.transitionElapsed += safeDt;
      const rawT = THREE.MathUtils.clamp(
        this.transitionElapsed / TITLE_TRANSITION_DURATION_SEC,
        0,
        1,
      );
      const ease =
        rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;

      this.camera.position.lerpVectors(this.transitionStartPos, this.desiredPos, ease);
      this.currentLookAt.lerpVectors(this.transitionStartLook, this.desiredLookAt, ease);
      this.camera.lookAt(this.currentLookAt);

      this.camera.fov = THREE.MathUtils.lerp(this.transitionStartFov, targetFov, ease);
      this.camera.updateProjectionMatrix();

      if (rawT >= 1) {
        this.transitionActive = false;
      }
      return;
    }

    this.currentLookAt.copy(this.desiredLookAt);

    const fovLerp = 1 - Math.exp(-7.5 * safeDt);
    const nextFov = THREE.MathUtils.lerp(this.camera.fov, targetFov, fovLerp);
    if (Math.abs(nextFov - this.camera.fov) > 0.01) {
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }
  }

  public dispose(): void {
    this.exitPointerLock();
    this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerCancel);
    window.removeEventListener('blur', this.handlePointerCancel);
    this.domElement.removeEventListener('wheel', this.handleWheel);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
    document.removeEventListener('pointerlockerror', this.handlePointerLockChange);
  }

  private updateChase(target: CameraTarget, dt: number, speedRatio: number): void {
    const forwardX = -Math.sin(target.heading);
    const forwardZ = -Math.cos(target.heading);
    const rightX = Math.cos(target.heading);
    const rightZ = -Math.sin(target.heading);

    const forwardSpeed = target.velocity.x * forwardX + target.velocity.z * forwardZ;
    const lateralSpeed = target.velocity.x * rightX + target.velocity.z * rightZ;
    const horizontalSpeed = Math.hypot(target.velocity.x, target.velocity.z);

    // 1. Drift-aware follow yaw: blends heading with travel vector during forward slides
    let desiredYaw = target.heading;
    if (horizontalSpeed > 3.5 && forwardSpeed > 1.8) {
      const travelYaw = Math.atan2(-target.velocity.x, -target.velocity.z);
      const slipDelta = this.wrapAngle(travelYaw - target.heading);
      desiredYaw = target.heading + slipDelta * 0.45;
    }

    // Tighter yaw tracking at speed so the car always feels planted and controllable
    const yawStiffness = THREE.MathUtils.lerp(6.5, 10.5, speedRatio);
    const yawAlpha = 1 - Math.exp(-yawStiffness * dt);
    this.followYaw = this.wrapAngle(
      this.followYaw + this.wrapAngle(desiredYaw - this.followYaw) * yawAlpha,
    );

    // 2. Natural driving auto-recenter for free-look offsets
    this.updateFreeLookRecenter(target.speedKmh, speedRatio, dt);

    // 3. Low-pass filtered longitudinal acceleration spring (eliminates discrete fixed-step buzzing!)
    const rawLonAccel = THREE.MathUtils.clamp((forwardSpeed - this.prevForwardSpeed) / dt, -16, 14);
    this.prevForwardSpeed = forwardSpeed;
    this.smoothedLonAccel = THREE.MathUtils.lerp(
      this.smoothedLonAccel,
      rawLonAccel,
      1 - Math.exp(-5.5 * dt),
    );

    // Pull back slightly on hard acceleration (+0.42m max), lean forward slightly on braking (-0.20m)
    const targetAccelOffset = THREE.MathUtils.clamp(this.smoothedLonAccel * 0.034, -0.2, 0.42);
    const springAlpha = 1 - Math.exp(-4.8 * dt);
    this.accelSpringOffset = THREE.MathUtils.lerp(
      this.accelSpringOffset,
      targetAccelOffset,
      springAlpha,
    );

    // Subtle lateral shift during corners/drifts to open sightlines into the turn
    const targetLateralShift = THREE.MathUtils.clamp(lateralSpeed * 0.03, -0.3, 0.3);
    this.lateralShiftOffset = THREE.MathUtils.lerp(
      this.lateralShiftOffset,
      targetLateralShift,
      1 - Math.exp(-5.2 * dt),
    );

    // Smooth vertical ground tracking so small off-road terrain bumps never jolt the horizon
    if (!this.hasSmoothedGroundY || Math.abs(target.position.y - this.smoothedGroundY) > 6.0) {
      this.smoothedGroundY = target.position.y;
      this.hasSmoothedGroundY = true;
    } else {
      const yTrackAlpha = 1 - Math.exp(-11.5 * dt);
      this.smoothedGroundY = THREE.MathUtils.lerp(
        this.smoothedGroundY,
        target.position.y,
        yTrackAlpha,
      );
    }

    // 4. Compute exact camera coordinates in the vehicle's local spherical frame (ZERO world-space lag)
    const targetBaseDist = target.chaseDistance ?? CHASE_BASE_DISTANCE;
    const targetHighDist = target.chaseDistance
      ? target.chaseDistance + 0.15
      : CHASE_HIGH_SPEED_DISTANCE;
    const baseDistance = THREE.MathUtils.lerp(targetBaseDist, targetHighDist, speedRatio);
    const distance = baseDistance + this.accelSpringOffset;

    // Slightly lower stance at high speed heightens road-rush perception
    const targetBaseHeight = target.chaseHeight ?? CHASE_BASE_HEIGHT;
    const targetHighHeight = target.chaseHeight
      ? Math.max(1.15, target.chaseHeight - 0.12)
      : CHASE_HIGH_SPEED_HEIGHT;
    const baseHeight = THREE.MathUtils.lerp(targetBaseHeight, targetHighHeight, speedRatio);
    const basePitch = Math.atan2(baseHeight - CHASE_LOOK_HEIGHT, distance);
    const effectivePitch = THREE.MathUtils.clamp(basePitch + this.freeLookPitch, 0.04, 1.15);
    const effectiveYaw = this.followYaw + this.freeLookYaw;

    const horizontalDist = Math.cos(effectivePitch) * distance;
    const verticalOffset = CHASE_LOOK_HEIGHT + Math.sin(effectivePitch) * distance;

    const sinYaw = Math.sin(effectiveYaw);
    const cosYaw = Math.cos(effectiveYaw);
    const camRightX = cosYaw;
    const camRightZ = -sinYaw;

    // Gentle, capped high-speed aerodynamic micro-vibration (never nauseating, never blurs HUD)
    const speedExcess = THREE.MathUtils.clamp((target.speedKmh - 130) / 140, 0, 1);
    const targetShakeAmp = speedExcess * speedExcess * 0.0045;
    this.smoothedShakeAmp = THREE.MathUtils.lerp(
      this.smoothedShakeAmp,
      targetShakeAmp,
      1 - Math.exp(-6.0 * dt),
    );
    let shakeX = 0;
    let shakeY = 0;
    if (this.smoothedShakeAmp > 0.0001) {
      this.shakeClock += dt * (9.0 + speedRatio * 5.0);
      shakeX = Math.sin(this.shakeClock * 1.15) * this.smoothedShakeAmp * 0.55;
      shakeY = Math.cos(this.shakeClock * 1.45) * this.smoothedShakeAmp;
    }

    // Fade lateral corner shift out while user is free-looking around the car
    const freeLookBlend = THREE.MathUtils.clamp(Math.abs(this.freeLookYaw) / 0.35, 0, 1);
    const activeLateral = this.lateralShiftOffset * (1 - freeLookBlend);
    const baseY = this.smoothedGroundY;

    this.desiredPos.set(
      target.position.x + sinYaw * horizontalDist + camRightX * (activeLateral + shakeX),
      Math.max(0.35, baseY + verticalOffset + shakeY),
      target.position.z + cosYaw * horizontalDist + camRightZ * (activeLateral + shakeX),
    );

    // Look ahead of the car when behind it; apply matching micro-offset to keep horizon calm (zero rotational whip!)
    const lookAheadDist = CHASE_LOOK_AHEAD * (1 - freeLookBlend);
    this.desiredLookAt.set(
      target.position.x - sinYaw * lookAheadDist + camRightX * shakeX * 0.75,
      baseY + CHASE_LOOK_HEIGHT + shakeY * 0.75,
      target.position.z - cosYaw * lookAheadDist + camRightZ * shakeX * 0.75,
    );

    this.camera.position.copy(this.desiredPos);
    this.camera.lookAt(this.desiredLookAt);
  }

  private updateHood(target: CameraTarget, dt: number): void {
    const speedRatio = THREE.MathUtils.clamp(target.speedKmh / MAX_SPEED_REF_KMH, 0, 1);
    this.updateFreeLookRecenter(target.speedKmh, speedRatio, dt);

    // Clamp head-look in hood view to natural driver glance range
    const glanceYaw = THREE.MathUtils.clamp(this.freeLookYaw, -0.95, 0.95);
    const glancePitch = THREE.MathUtils.clamp(-this.freeLookPitch * 0.45, -0.22, 0.28);

    this.worldHoodOffset.copy(target.hoodOffset).applyQuaternion(target.quaternion);
    this.desiredPos.copy(target.position).add(this.worldHoodOffset);

    this.forwardVec
      .set(-Math.sin(glanceYaw), -0.025 + glancePitch, -Math.cos(glanceYaw))
      .normalize()
      .applyQuaternion(target.quaternion);

    this.desiredLookAt.copy(this.desiredPos).addScaledVector(this.forwardVec, 24);

    this.camera.position.copy(this.desiredPos);
    this.camera.lookAt(this.desiredLookAt);
  }

  private updateOrbit(target: CameraTarget): void {
    const worldAngle = target.heading + this.orbitYaw;
    const cosPitch = Math.cos(this.orbitPitch);
    const sinPitch = Math.sin(this.orbitPitch);

    this.desiredPos.set(
      target.position.x + Math.sin(worldAngle) * cosPitch * this.orbitDistance,
      Math.max(0.35, target.position.y + 0.9 + sinPitch * this.orbitDistance),
      target.position.z + Math.cos(worldAngle) * cosPitch * this.orbitDistance,
    );
    this.desiredLookAt.set(
      target.position.x,
      target.position.y + 0.85,
      target.position.z,
    );

    this.camera.position.copy(this.desiredPos);
    this.camera.lookAt(this.desiredLookAt);
  }

  /**
   * Smoothly pulls free-look angles back behind the vehicle once the player has
   * stopped moving the mouse for `AUTO_RECENTER_DELAY_SEC` while driving.
   * When parked (< 6 km/h), holds the user's angle so they can inspect the car freely.
   */
  private updateFreeLookRecenter(speedKmh: number, speedRatio: number, dt: number): void {
    if (speedKmh < AUTO_RECENTER_MIN_SPEED_KMH) {
      return;
    }

    const idleElapsed = this.timeSinceMouseMove - AUTO_RECENTER_DELAY_SEC;
    if (idleElapsed <= 0) {
      return;
    }

    // Smooth ease-in ramp so recentering begins gently instead of snapping
    const ramp = THREE.MathUtils.clamp(idleElapsed / AUTO_RECENTER_RAMP_SEC, 0, 1);
    const smoothRamp = ramp * ramp * (3 - 2 * ramp);
    const baseRate = THREE.MathUtils.lerp(2.0, 4.4, speedRatio) * smoothRamp;
    const alpha = 1 - Math.exp(-baseRate * dt);

    this.freeLookYaw = this.wrapAngle(this.freeLookYaw * (1 - alpha));
    this.freeLookPitch = this.freeLookPitch * (1 - alpha);

    if (Math.abs(this.freeLookYaw) < 0.001) this.freeLookYaw = 0;
    if (Math.abs(this.freeLookPitch) < 0.001) this.freeLookPitch = 0;
  }

  private wrapAngle(angle: number): number {
    let a = angle;
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  private readonly handlePointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.domElement;
    this.isDragging = false;
    this.activePointerId = null;
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (this.pointerLocked || this.isDragging) return;
    if (this.titleShowcaseActive) {
      if (this.lobbyScene !== 'garage' || (event.pointerType === 'mouse' && event.button !== 0)) return;
      this.isDragging = true;
      this.activePointerId = event.pointerId;
      this.garageIdleSeconds = 0;
      this.lastPointerX = event.clientX;
      this.lastPointerY = event.clientY;
      return;
    }
    if (!this.adminMode && this.getMode() !== 'orbit' && this.getMode() !== 'chase') return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    this.isDragging = true;
    this.activePointerId = event.pointerId;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    const mode = this.getMode();

    if (this.pointerLocked) {
      const dx = event.movementX;
      const dy = event.movementY;
      if (dx === 0 && dy === 0) return;

      if (this.adminMode) {
        this.adminYaw = this.wrapAngle(this.adminYaw - dx * MOUSE_SENSITIVITY_X);
        this.adminPitch = THREE.MathUtils.clamp(
          this.adminPitch - dy * MOUSE_SENSITIVITY_Y,
          -1.48,
          1.48,
        );
        return;
      }

      if (mode === 'orbit') {
        this.orbitYaw = this.wrapAngle(this.orbitYaw - dx * MOUSE_SENSITIVITY_X);
        this.orbitPitch = THREE.MathUtils.clamp(
          this.orbitPitch + dy * MOUSE_SENSITIVITY_Y,
          0.05,
          1.2,
        );
      } else {
        this.freeLookYaw = this.wrapAngle(this.freeLookYaw - dx * MOUSE_SENSITIVITY_X);
        this.freeLookPitch = THREE.MathUtils.clamp(
          this.freeLookPitch + dy * MOUSE_SENSITIVITY_Y,
          -0.14,
          0.95,
        );
        this.timeSinceMouseMove = 0;
      }
      return;
    }

    if (!this.isDragging || event.pointerId !== this.activePointerId) return;
    const dx = event.clientX - this.lastPointerX;
    const dy = event.clientY - this.lastPointerY;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;

    if (this.titleShowcaseActive && this.lobbyScene === 'garage') {
      this.garageOrbitYaw = this.wrapAngle(this.garageOrbitYaw - dx * 0.007);
      this.garageOrbitPitch = THREE.MathUtils.clamp(
        this.garageOrbitPitch + dy * 0.005,
        0.06,
        0.92,
      );
      this.garageIdleSeconds = 0;
      return;
    }

    if (this.adminMode) {
      this.adminYaw = this.wrapAngle(this.adminYaw - dx * 0.0045);
      this.adminPitch = THREE.MathUtils.clamp(this.adminPitch - dy * 0.004, -1.48, 1.48);
      return;
    }

    if (mode === 'orbit') {
      this.orbitYaw = this.wrapAngle(this.orbitYaw - dx * 0.006);
      this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + dy * 0.005, 0.05, 1.2);
    } else if (mode === 'chase') {
      this.freeLookYaw = this.wrapAngle(this.freeLookYaw - dx * 0.0055);
      this.freeLookPitch = THREE.MathUtils.clamp(this.freeLookPitch + dy * 0.0045, -0.14, 0.95);
      this.timeSinceMouseMove = 0;
    }
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointerId) return;
    this.isDragging = false;
    this.activePointerId = null;
  };

  private readonly handlePointerCancel = (event?: Event): void => {
    if (event instanceof PointerEvent && event.pointerId !== this.activePointerId) return;
    this.isDragging = false;
    this.activePointerId = null;
  };

  private readonly handleWheel = (event: WheelEvent): void => {
    if (this.titleShowcaseActive && this.lobbyScene === 'garage') {
      this.garageZoomFactor = THREE.MathUtils.clamp(
        this.garageZoomFactor + event.deltaY * 0.0008,
        0.72,
        1.55,
      );
      this.garageIdleSeconds = 0;
      return;
    }

    if (this.adminMode) {
      // Mouse wheel scales Admin Free-Cam flight speed smoothly (scroll up = faster)
      const factor = event.deltaY < 0 ? 1.16 : 1 / 1.16;
      this.adminFlySpeed = THREE.MathUtils.clamp(
        this.adminFlySpeed * factor,
        ADMIN_MIN_SPEED,
        ADMIN_MAX_SPEED,
      );
      return;
    }

    if (this.getMode() !== 'orbit') return;
    this.orbitDistance = THREE.MathUtils.clamp(
      this.orbitDistance + event.deltaY * 0.004,
      3.5,
      14.0,
    );
  };
}
