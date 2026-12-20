import * as THREE from 'three';
import type { InputState } from '../core/Input';
import type { VehicleConfig } from '../data/vehicles/types';

export type SurfaceMaterialKind = 'asphalt' | 'gravel' | 'grass';

export interface GroundSurfaceSample {
  height: number;
  nx: number;
  ny: number;
  nz: number;
  surface?: SurfaceMaterialKind;
  inTunnel?: boolean;
  onBridge?: boolean;
  signedLateral?: number;
  roadX?: number;
  roadZ?: number;
  roadRx?: number;
  roadRz?: number;
  maxSafeLateral?: number;
  boundaryPushX?: number;
  boundaryPushZ?: number;
  boundaryPenetration?: number;
}

export type GroundHeightSampler = (
  x: number,
  z: number,
  hintY?: number,
) => GroundSurfaceSample;

export interface VehiclePhysicsState {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  /** Yaw heading in radians (0 faces -Z; positive turns left) */
  heading: number;
  /** Angular yaw velocity in rad/s */
  yawRate: number;
  /** Signed forward speed in m/s along vehicle heading */
  forwardSpeed: number;
  /** Signed lateral slip speed in m/s along vehicle right vector */
  lateralSpeed: number;
  /** Unsigned ground speed in km/h */
  speedKmh: number;
  /** Current engine RPM */
  rpm: number;
  /** Vehicle redline RPM */
  maxRpm: number;
  /** Current gear: -1 = Reverse, 1..N = Forward gears */
  gear: number;
  /** Human-readable gear string ("R", "1", "2", ...) */
  gearDisplay: string;
  /** Smoothed accelerator load (0..1) */
  throttle: number;
  /** Brake input (0..1) */
  brake: number;
  /** Handbrake input state */
  handbrake: boolean;
  /** True whenever brake pedal or handbrake is actively pressed (drives brake lights) */
  isBraking: boolean;
  /** Current front wheel steering angle in radians (+left, -right) */
  steerAngle: number;
  /** Cumulative wheel rotation angle in radians for visual wheel spin */
  wheelSpinAngle: number;
  /** Slip angle in radians between heading and velocity */
  slipAngle: number;
  /** Whether the vehicle is currently sliding / drifting */
  isDrifting: boolean;
  /** Body pitch angle in radians (squat/dive visual feedback) */
  pitchAngle: number;
  /** Body roll angle in radians (cornering roll visual feedback) */
  rollAngle: number;
  /** Road terrain pitch angle in radians (+nose up uphill) */
  roadPitchAngle: number;
  /** Road terrain roll angle in radians (+lean left) */
  roadRollAngle: number;
  /** Active driving surface under tires ('asphalt' | 'gravel' | 'grass') */
  surface: SurfaceMaterialKind;
  /** True while driving inside an enclosed mountain tunnel (auto-activates headlights) */
  inTunnel: boolean;
}

const GRAVITY = 9.81;
const AIR_DENSITY = 1.225;
const FRONTAL_AREA_ESTIMATE = 2.15;
const DRIVETRAIN_EFFICIENCY = 0.86;
const SHIFT_CUT_DURATION = 0.16;
const SHIFT_COOLDOWN_DURATION = 0.34;
const WORLD_HALF_BOUND = 4500;

/**
 * Responsive simcade vehicle dynamics driven strictly by VehicleConfig.
 * Implements gear-ratio torque delivery, automatic shifting with smooth RPM drop,
 * speed-sensitive steering, and controllable drift/slip physics.
 */
export class VehiclePhysics {
  private readonly config: VehicleConfig;
  private groundSampler: GroundHeightSampler | null = null;

  private readonly state: VehiclePhysicsState;
  private smoothedSteerInput = 0;
  private shiftCutTimer = 0;
  private shiftCooldown = 0;
  private pendingGearChanged = false;
  private prevForwardSpeed = 0;
  private prevLateralSpeed = 0;
  private revLimiterPhase = 0;

  constructor(config: VehicleConfig) {
    this.config = config;
    this.state = {
      position: new THREE.Vector3(0, 0, 0),
      velocity: new THREE.Vector3(0, 0, 0),
      heading: 0,
      yawRate: 0,
      forwardSpeed: 0,
      lateralSpeed: 0,
      speedKmh: 0,
      rpm: config.physics.idleRpm,
      maxRpm: config.physics.redlineRpm,
      gear: 1,
      gearDisplay: '1',
      throttle: 0,
      brake: 0,
      handbrake: false,
      isBraking: false,
      steerAngle: 0,
      wheelSpinAngle: 0,
      slipAngle: 0,
      isDrifting: false,
      pitchAngle: 0,
      rollAngle: 0,
      roadPitchAngle: 0,
      roadRollAngle: 0,
      surface: 'asphalt',
      inTunnel: false,
    };
  }

  /** Attaches an optional terrain/road height & normal sampler for elevated maps (e.g., Alpine Pass). */
  public setGroundSampler(sampler: GroundHeightSampler | null): void {
    this.groundSampler = sampler;
  }

  /** Atomically shifts vehicle coordinates during Floating Origin rebasing without disturbing speed/RPM/gear. */
  public shiftPosition(dx: number, dy: number, dz: number): void {
    this.state.position.x += dx;
    this.state.position.y += dy;
    this.state.position.z += dz;
  }

  public getState(): Readonly<VehiclePhysicsState> {
    return this.state;
  }

  /**
   * Consumes and clears the latched gear-shift flag.
   * Safe to call once per render frame even when multiple fixed physics steps ran.
   */
  public consumeGearChanged(): boolean {
    const changed = this.pendingGearChanged;
    this.pendingGearChanged = false;
    return changed;
  }

  public reset(position = new THREE.Vector3(0, 0, 0), heading = 0): void {
    this.state.position.copy(position);
    this.state.velocity.set(0, 0, 0);
    this.state.heading = heading;
    this.state.yawRate = 0;
    this.state.forwardSpeed = 0;
    this.state.lateralSpeed = 0;
    this.state.speedKmh = 0;
    this.state.rpm = this.config.physics.idleRpm;
    this.state.gear = 1;
    this.state.gearDisplay = '1';
    this.state.throttle = 0;
    this.state.brake = 0;
    this.state.handbrake = false;
    this.state.isBraking = false;
    this.state.steerAngle = 0;
    this.state.wheelSpinAngle = 0;
    this.state.slipAngle = 0;
    this.state.isDrifting = false;
    this.state.pitchAngle = 0;
    this.state.rollAngle = 0;
    if (this.groundSampler) {
      const g = this.groundSampler(position.x, position.z, position.y);
      this.state.position.y = g.height;
      this.state.surface = g.surface ?? 'asphalt';
      this.state.inTunnel = Boolean(g.inTunnel);
      const sinH = Math.sin(heading);
      const cosH = Math.cos(heading);
      const fwdX = -sinH;
      const fwdZ = -cosH;
      const rightX = cosH;
      const rightZ = -sinH;
      const slopeFwd = -(g.nx * fwdX + g.nz * fwdZ) / Math.max(g.ny, 0.25);
      const slopeLat = -(g.nx * rightX + g.nz * rightZ) / Math.max(g.ny, 0.25);
      this.state.roadPitchAngle = THREE.MathUtils.clamp(Math.atan(slopeFwd), -0.35, 0.35);
      this.state.roadRollAngle = THREE.MathUtils.clamp(-Math.atan(slopeLat), -0.25, 0.25);
    } else {
      this.state.roadPitchAngle = 0;
      this.state.roadRollAngle = 0;
      this.state.surface = 'asphalt';
      this.state.inTunnel = false;
    }
    this.smoothedSteerInput = 0;
    this.shiftCutTimer = 0;
    this.shiftCooldown = 0;
    this.pendingGearChanged = false;
    this.prevForwardSpeed = 0;
    this.prevLateralSpeed = 0;
  }

  public step(input: Readonly<InputState>, dt: number): void {
    const phys = this.config.physics;
    const wheelRadius = this.config.model.wheelRadius;

    // 1. Decompose world velocity into vehicle-local forward (-Z) and right (+X) axes
    const sinH = Math.sin(this.state.heading);
    const cosH = Math.cos(this.state.heading);
    const forwardX = -sinH;
    const forwardZ = -cosH;
    const rightX = cosH;
    const rightZ = -sinH;

    let forwardSpeed = this.state.velocity.x * forwardX + this.state.velocity.z * forwardZ;
    let lateralSpeed = this.state.velocity.x * rightX + this.state.velocity.z * rightZ;
    const absSpeed = Math.hypot(forwardSpeed, lateralSpeed);

    // 2. Timers & Gear Selection
    this.shiftCutTimer = Math.max(0, this.shiftCutTimer - dt);
    this.shiftCooldown = Math.max(0, this.shiftCooldown - dt);

    const wantsReverse =
      input.brake > 0.1 && input.throttle < 0.1 && forwardSpeed <= 0.6;
    const wantsForward =
      input.throttle > 0.1 && forwardSpeed >= -0.6;

    if (this.state.gear >= 1 && wantsReverse) {
      this.setGear(-1, false);
    } else if (this.state.gear === -1 && wantsForward) {
      this.setGear(1, false);
    }

    // Interpret accelerator & brake depending on whether we are in Reverse or Drive
    let engineThrottle = 0;
    let brakePedal = 0;

    if (this.state.gear === -1) {
      if (input.brake > 0.1) {
        engineThrottle = input.brake;
      }
      if (input.throttle > 0.1 && forwardSpeed < -0.1) {
        brakePedal = input.throttle;
      }
    } else {
      engineThrottle = input.throttle;
      brakePedal = input.brake;
    }

    // Smooth throttle response slightly for realistic engine load feel
    const throttleRate = engineThrottle > this.state.throttle ? 14 : 10;
    this.state.throttle = THREE.MathUtils.lerp(
      this.state.throttle,
      this.shiftCutTimer > 0 ? 0.08 : engineThrottle,
      1 - Math.exp(-throttleRate * dt),
    );
    this.state.brake = brakePedal;
    this.state.handbrake = input.handbrake;
    this.state.isBraking = input.brake > 0.05 || input.handbrake;

    // 3. Automatic Gearbox Shifting (Forward gears)
    const activeGearRatio = this.getActiveGearRatio();
    const coupledRpm = this.speedToEngineRpm(Math.abs(forwardSpeed), activeGearRatio, wheelRadius);

    if (this.state.gear >= 1 && this.shiftCooldown <= 0) {
      const maxGear = phys.gearRatios.length;
      if (
        this.state.gear < maxGear &&
        coupledRpm >= phys.upshiftRpm &&
        engineThrottle > 0.15
      ) {
        this.setGear(this.state.gear + 1, true);
      } else if (
        this.state.gear > 1 &&
        coupledRpm <= phys.downshiftRpm &&
        Math.abs(forwardSpeed) > 1.5
      ) {
        // Avoid ping-ponging into redline on downshift
        const lowerRatio = phys.gearRatios[this.state.gear - 2];
        const predictedRpm = this.speedToEngineRpm(Math.abs(forwardSpeed), lowerRatio, wheelRadius);
        if (predictedRpm < phys.upshiftRpm * 0.9) {
          this.setGear(this.state.gear - 1, true);
        }
      }
    }

    // 4. Engine RPM Simulation (smooth clutch slip, rev-limiter, and shift RPM drop)
    const updatedRatio = this.getActiveGearRatio();
    const wheelDrivenRpm = this.speedToEngineRpm(Math.abs(forwardSpeed), updatedRatio, wheelRadius);

    // Blend clutch engagement at low speeds so launches rev responsively
    const clutchFactor = THREE.MathUtils.clamp(Math.abs(forwardSpeed) / 4.2, 0, 1);
    const launchRevTarget = phys.idleRpm + engineThrottle * (phys.redlineRpm * 0.42);
    let targetRpm = THREE.MathUtils.lerp(launchRevTarget, wheelDrivenRpm, clutchFactor);

    // Slight wheelspin RPM flare during handbrake or high-slip RWD drifts
    if (this.state.isDrifting && engineThrottle > 0.25 && phys.driveType !== 'FWD') {
      targetRpm += engineThrottle * 520;
    }

    targetRpm = THREE.MathUtils.clamp(targetRpm, phys.idleRpm, phys.redlineRpm);

    // Smooth RPM inertia: faster rise under throttle, natural drop during upshifts
    const rpmLambda =
      this.shiftCutTimer > 0
        ? 9.5
        : targetRpm > this.state.rpm
          ? 12.0
          : 7.5;
    this.state.rpm = THREE.MathUtils.lerp(
      this.state.rpm,
      targetRpm,
      1 - Math.exp(-rpmLambda * dt),
    );

    // Subtle rev-limiter bounce at redline in top gear or reverse
    const atRedline = this.state.rpm >= phys.redlineRpm - 60 && engineThrottle > 0.5;
    let revLimiterCut = 1;
    if (atRedline) {
      this.revLimiterPhase += dt * 42;
      revLimiterCut = Math.sin(this.revLimiterPhase) > 0 ? 1 : 0.15;
    }

    // 5. Longitudinal Forces (Engine Drive, Engine Braking, Service Brake, Handbrake, Surface Drag)
    const activeSurface = this.state.surface;
    const surfaceGripMult =
      activeSurface === 'grass' ? 0.78 : activeSurface === 'gravel' ? 0.88 : 1.0;
    const surfaceRollingMult =
      activeSurface === 'grass' ? 2.45 : activeSurface === 'gravel' ? 1.68 : 1.0;

    const torqueMult = this.sampleTorqueCurve(this.state.rpm);
    const effectiveThrottle = this.shiftCutTimer > 0 ? 0 : engineThrottle * revLimiterCut;
    const engineTorque = phys.maxTorque * torqueMult * effectiveThrottle;

    const totalRatio = updatedRatio * phys.finalDrive;
    const rawDriveForce = (engineTorque * totalRatio * DRIVETRAIN_EFFICIENCY) / wheelRadius;
    const maxLongitudinalTraction = phys.grip * surfaceGripMult * phys.mass * GRAVITY * 1.15;
    const driveSign = this.state.gear === -1 ? -1 : 1;
    let longitudinalForce = Math.min(rawDriveForce, maxLongitudinalTraction) * driveSign;

    // Reverse speed cap (~55 km/h realistic reverse gear limit)
    if (this.state.gear === -1 && forwardSpeed < -15.5 && longitudinalForce < 0) {
      longitudinalForce = 0;
    }

    // Engine braking when coasting off-throttle
    if (engineThrottle < 0.05 && Math.abs(forwardSpeed) > 0.3) {
      const engineBrake = 180 + (this.state.rpm / phys.redlineRpm) * 520;
      longitudinalForce -= Math.sign(forwardSpeed) * engineBrake;
    }

    // Service brakes & handbrake longitudinal deceleration
    if (brakePedal > 0.01 && Math.abs(forwardSpeed) > 0.05) {
      longitudinalForce -= Math.sign(forwardSpeed) * phys.brakeForce * brakePedal;
    }
    if (input.handbrake && Math.abs(forwardSpeed) > 0.1) {
      longitudinalForce -= Math.sign(forwardSpeed) * phys.brakeForce * 0.42;
    }

    // Aerodynamic drag, surface-adjusted rolling resistance & mild road slope gravity component
    const aeroDrag = 0.5 * AIR_DENSITY * phys.dragCoeff * FRONTAL_AREA_ESTIMATE * forwardSpeed * Math.abs(forwardSpeed);
    const rollingDrag = phys.rollingResistance * surfaceRollingMult * phys.mass * GRAVITY * Math.sign(forwardSpeed);
    if (Math.abs(forwardSpeed) > 0.05) {
      longitudinalForce -= aeroDrag + rollingDrag;
    }
    if (this.groundSampler && Math.abs(this.state.roadPitchAngle) > 0.004) {
      longitudinalForce -= Math.sin(this.state.roadPitchAngle) * phys.mass * GRAVITY * 0.65;
    }

    const forwardAccel = longitudinalForce / phys.mass;
    const nextForwardSpeed = forwardSpeed + forwardAccel * dt;

    // Prevent braking or drag from reversing velocity past zero when stopping
    if (
      brakePedal > 0.05 &&
      Math.sign(nextForwardSpeed) !== Math.sign(forwardSpeed) &&
      Math.abs(forwardSpeed) < 2.5
    ) {
      forwardSpeed = 0;
    } else if (
      engineThrottle < 0.05 &&
      Math.abs(forwardSpeed) < 0.15 &&
      Math.abs(nextForwardSpeed) < 0.15
    ) {
      forwardSpeed = 0;
    } else {
      forwardSpeed = nextForwardSpeed;
    }

    // 6. Speed-Sensitive Steering
    const steerSmoothRate = Math.abs(input.steer) > 0.01 ? 8.5 : 11.5;
    this.smoothedSteerInput = THREE.MathUtils.lerp(
      this.smoothedSteerInput,
      input.steer,
      1 - Math.exp(-steerSmoothRate * dt),
    );

    const maxSteerRad = THREE.MathUtils.degToRad(phys.maxSteerAngleDeg);
    const speedNorm = absSpeed / 26;
    const speedSensitivity = Math.max(
      phys.highSpeedSteerFactor,
      1 / (1 + Math.pow(speedNorm, 1.55)),
    );
    this.state.steerAngle = this.smoothedSteerInput * maxSteerRad * speedSensitivity;

    // 7. Lateral Grip, Drift & Yaw Dynamics
    const isPowerSliding =
      phys.driveType === 'RWD' &&
      engineThrottle > 0.65 &&
      Math.abs(this.smoothedSteerInput) > 0.35 &&
      forwardSpeed > 9.5;

    let effectiveGrip = phys.grip * surfaceGripMult;
    if (input.handbrake) {
      effectiveGrip *= 1 - phys.driftSlipFactor;
    } else if (isPowerSliding) {
      effectiveGrip *= 1 - phys.driftSlipFactor * 0.42;
    } else if (phys.driveType === 'AWD') {
      effectiveGrip *= 1.08;
    }

    // Kinematic target yaw rate from bicycle geometry
    const speedSteerFactor = THREE.MathUtils.clamp(Math.abs(forwardSpeed) / 1.5, 0, 1);
    let targetYawRate = 0;
    if (speedSteerFactor > 0.001) {
      const effectiveForward = Math.sign(forwardSpeed) * Math.max(Math.abs(forwardSpeed), 1.5);
      // Scale curvature down gently at high speed so car doesn't spin out instantaneously
      const stabilityScale = 1 / (1 + (absSpeed * absSpeed) / 1150);
      targetYawRate =
        (effectiveForward / phys.wheelbase) *
        Math.tan(this.state.steerAngle) *
        speedSteerFactor *
        stabilityScale;

      // Extra controllable yaw rotation while drifting (handbrake or RWD power slide)
      if (input.handbrake && forwardSpeed > 4.5) {
        targetYawRate += this.smoothedSteerInput * 1.15 * Math.min(forwardSpeed / 18, 1);
      } else if (isPowerSliding) {
        targetYawRate += this.smoothedSteerInput * 0.48;
      }

      // Mild FWD understeer under heavy full throttle
      if (phys.driveType === 'FWD' && engineThrottle > 0.7 && forwardSpeed > 8) {
        targetYawRate *= 0.84;
      }
    }

    const yawResponse = input.handbrake ? 5.2 : 8.5;
    this.state.yawRate = THREE.MathUtils.lerp(
      this.state.yawRate,
      targetYawRate,
      1 - Math.exp(-yawResponse * dt),
    );
    this.state.heading += this.state.yawRate * dt;

    // Lateral tire restoring force (allows smooth progressive drift instead of instant snap)
    const maxLateralAccel = effectiveGrip * GRAVITY * 1.15;
    const lateralStiffness = input.handbrake ? 2.6 : isPowerSliding ? 4.4 : 8.2;
    const desiredLateralAccel = THREE.MathUtils.clamp(
      -lateralSpeed * lateralStiffness,
      -maxLateralAccel,
      maxLateralAccel,
    );
    lateralSpeed += desiredLateralAccel * dt;

    // Gentle drift bleed so sideways slides lose a bit of forward speed naturally
    if (Math.abs(lateralSpeed) > 1.5) {
      const driftDrag = Math.min(Math.abs(lateralSpeed) * 0.14, 2.2);
      forwardSpeed -= Math.sign(forwardSpeed) * driftDrag * dt;
    }

    if (Math.abs(lateralSpeed) < 0.02 && Math.abs(this.state.yawRate) < 0.01) {
      lateralSpeed = 0;
    }

    // 8. Reconstruct World Velocity & Integrate Position
    const newSinH = Math.sin(this.state.heading);
    const newCosH = Math.cos(this.state.heading);
    const newForwardX = -newSinH;
    const newForwardZ = -newCosH;
    const newRightX = newCosH;
    const newRightZ = -newSinH;

    this.state.velocity.set(
      newForwardX * forwardSpeed + newRightX * lateralSpeed,
      0,
      newForwardZ * forwardSpeed + newRightZ * lateralSpeed,
    );

    this.state.position.addScaledVector(this.state.velocity, dt);

    // Keep vehicle inside the 2000x2000 test ground seamlessly by wrapping or clamping gently
    this.state.position.x = THREE.MathUtils.clamp(
      this.state.position.x,
      -WORLD_HALF_BOUND,
      WORLD_HALF_BOUND,
    );
    this.state.position.z = THREE.MathUtils.clamp(
      this.state.position.z,
      -WORLD_HALF_BOUND,
      WORLD_HALF_BOUND,
    );

    // Follow 3D road/terrain elevation, surface normal & invisible guardrail/lakeshore boundary collider
    if (this.groundSampler) {
      let ground = this.groundSampler(
        this.state.position.x,
        this.state.position.z,
        this.state.position.y,
      );

      // Invisible Boundary Collider: keep vehicle safely inside road/meadow corridor (never sink in lake or fall off cliff!)
      if (
        ground.maxSafeLateral !== undefined &&
        ground.signedLateral !== undefined &&
        ground.roadX !== undefined &&
        ground.roadZ !== undefined &&
        ground.roadRx !== undefined &&
        ground.roadRz !== undefined &&
        Math.abs(ground.signedLateral) > ground.maxSafeLateral
      ) {
        const clampedLat =
          Math.sign(ground.signedLateral) * ground.maxSafeLateral;
        this.state.position.x = ground.roadX + ground.roadRx * clampedLat;
        this.state.position.z = ground.roadZ + ground.roadRz * clampedLat;

        // Deflect outward lateral velocity along the guardrail barrier & bleed slight scrape energy
        const outwardSign = Math.sign(ground.signedLateral);
        const wallOutX = ground.roadRx * outwardSign;
        const wallOutZ = ground.roadRz * outwardSign;
        const vOut = this.state.velocity.x * wallOutX + this.state.velocity.z * wallOutZ;
        if (vOut > 0) {
          this.state.velocity.x -= wallOutX * vOut * 1.1;
          this.state.velocity.z -= wallOutZ * vOut * 1.1;
          forwardSpeed = this.state.velocity.x * newForwardX + this.state.velocity.z * newForwardZ;
          lateralSpeed = this.state.velocity.x * newRightX + this.state.velocity.z * newRightZ;
        }

        ground = this.groundSampler(
          this.state.position.x,
          this.state.position.z,
          this.state.position.y,
        );
      }

      // Open-World Shoreline & Steep Outer Mountain Foot Perimeter Deflector
      if (
        ground.boundaryPenetration !== undefined &&
        ground.boundaryPenetration > 0 &&
        ground.boundaryPushX !== undefined &&
        ground.boundaryPushZ !== undefined
      ) {
        const px = ground.boundaryPushX;
        const pz = ground.boundaryPushZ;
        const pen = Math.min(ground.boundaryPenetration, 4.5);
        this.state.position.x += px * pen;
        this.state.position.z += pz * pen;

        const vInto = -(this.state.velocity.x * px + this.state.velocity.z * pz);
        if (vInto > 0) {
          this.state.velocity.x += px * vInto * 1.08;
          this.state.velocity.z += pz * vInto * 1.08;
          forwardSpeed = this.state.velocity.x * newForwardX + this.state.velocity.z * newForwardZ;
          lateralSpeed = this.state.velocity.x * newRightX + this.state.velocity.z * newRightZ;
        }

        ground = this.groundSampler(
          this.state.position.x,
          this.state.position.z,
          this.state.position.y,
        );
      }

      this.state.surface = ground.surface ?? 'asphalt';
      this.state.inTunnel = Boolean(ground.inTunnel);

      const yAlpha = 1 - Math.exp(-32 * dt);
      this.state.position.y = THREE.MathUtils.lerp(this.state.position.y, ground.height, yAlpha);

      const slopeFwd = -(ground.nx * newForwardX + ground.nz * newForwardZ) / Math.max(ground.ny, 0.25);
      const slopeLat = -(ground.nx * newRightX + ground.nz * newRightZ) / Math.max(ground.ny, 0.25);
      const targetRoadPitch = THREE.MathUtils.clamp(Math.atan(slopeFwd), -0.35, 0.35);
      const targetRoadRoll = THREE.MathUtils.clamp(-Math.atan(slopeLat), -0.25, 0.25);
      const slopeAlpha = 1 - Math.exp(-12 * dt);
      this.state.roadPitchAngle = THREE.MathUtils.lerp(
        this.state.roadPitchAngle,
        targetRoadPitch,
        slopeAlpha,
      );
      this.state.roadRollAngle = THREE.MathUtils.lerp(
        this.state.roadRollAngle,
        targetRoadRoll,
        slopeAlpha,
      );
    } else {
      this.state.position.y = 0;
      this.state.roadPitchAngle = 0;
      this.state.roadRollAngle = 0;
      this.state.surface = 'asphalt';
      this.state.inTunnel = false;
    }

    // 9. Derived Telemetry & Visual Chassis Pitch/Roll
    this.state.forwardSpeed = forwardSpeed;
    this.state.lateralSpeed = lateralSpeed;
    this.state.speedKmh = Math.hypot(forwardSpeed, lateralSpeed) * 3.6;
    this.state.wheelSpinAngle += (forwardSpeed / wheelRadius) * dt;

    this.state.slipAngle =
      absSpeed > 1.0 ? Math.atan2(lateralSpeed, Math.max(Math.abs(forwardSpeed), 1.0)) : 0;

    this.state.isDrifting =
      this.state.speedKmh > 18 &&
      (Math.abs(this.state.slipAngle) > 0.17 ||
        (input.handbrake && Math.abs(lateralSpeed) > 1.6));

    // Smooth suspension squat/dive and cornering body roll
    const lonAccel = (forwardSpeed - this.prevForwardSpeed) / dt;
    const latAccel = (lateralSpeed - this.prevLateralSpeed) / dt + forwardSpeed * this.state.yawRate;
    this.prevForwardSpeed = forwardSpeed;
    this.prevLateralSpeed = lateralSpeed;

    const targetPitch = THREE.MathUtils.clamp(lonAccel * 0.0028, -0.045, 0.045);
    const targetRoll = THREE.MathUtils.clamp(-latAccel * 0.0034, -0.065, 0.065);
    const bodyDamp = 1 - Math.exp(-9 * dt);
    this.state.pitchAngle = THREE.MathUtils.lerp(this.state.pitchAngle, targetPitch, bodyDamp);
    this.state.rollAngle = THREE.MathUtils.lerp(this.state.rollAngle, targetRoll, bodyDamp);
  }

  private setGear(newGear: number, triggerShiftEvent: boolean): void {
    if (newGear === this.state.gear) return;
    const wasUpshift = newGear > this.state.gear && this.state.gear >= 1;
    this.state.gear = newGear;
    this.state.gearDisplay = newGear === -1 ? 'R' : String(newGear);

    if (triggerShiftEvent) {
      this.pendingGearChanged = true;
      this.shiftCooldown = SHIFT_COOLDOWN_DURATION;
      if (wasUpshift) {
        this.shiftCutTimer = SHIFT_CUT_DURATION;
      }
    }
  }

  private getActiveGearRatio(): number {
    const phys = this.config.physics;
    if (this.state.gear === -1) {
      return phys.reverseRatio;
    }
    const index = THREE.MathUtils.clamp(this.state.gear - 1, 0, phys.gearRatios.length - 1);
    return phys.gearRatios[index];
  }

  private speedToEngineRpm(absForwardSpeed: number, gearRatio: number, wheelRadius: number): number {
    const wheelRps = absForwardSpeed / (2 * Math.PI * wheelRadius);
    return wheelRps * 60 * gearRatio * this.config.physics.finalDrive;
  }

  /**
   * Normalized engine torque curve (0.58 at idle -> 1.0 peak around 62% RPM -> 0.82 at redline).
   */
  private sampleTorqueCurve(rpm: number): number {
    const { idleRpm, redlineRpm } = this.config.physics;
    const rpmNorm = THREE.MathUtils.clamp(
      (rpm - idleRpm) / Math.max(redlineRpm - idleRpm, 1),
      0,
      1,
    );

    const peakNorm = 0.62;
    if (rpmNorm <= peakNorm) {
      const t = rpmNorm / peakNorm;
      // Smooth S-curve rise into peak torque band
      return 0.58 + 0.42 * (t * (2 - t));
    }
    const t = (rpmNorm - peakNorm) / (1 - peakNorm);
    return 1.0 - 0.18 * (t * t);
  }
}
