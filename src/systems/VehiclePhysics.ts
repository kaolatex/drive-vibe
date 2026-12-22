import * as THREE from 'three';
import type { InputState } from '../core/Input';
import type {
  DriveType,
  VehicleConfig,
  VehicleDriftProfile,
} from '../data/vehicles/types';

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
  /** Slip angle in radians between heading and velocity (+tail right / left drift, -tail left / right drift) */
  slipAngle: number;
  /** Signed chassis drift angle in degrees (0 when stationary / low speed) */
  driftAngle: number;
  /** Dynamic rear axle normal load fraction (0..1, < 0.5 under braking weight transfer) */
  rearLoadRatio: number;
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

/** Fallback drivetrain drift profiles if a VehicleConfig omits `physics.driftProfile` (DRY). */
function resolveDefaultDriftProfile(
  driveType: DriveType,
  driftSlipFactor: number,
  isMotorcycle: boolean,
): VehicleDriftProfile {
  if (isMotorcycle) {
    return {
      rearGripFactor: 1.06,
      slipPeakDeg: 7.2,
      postPeakGripRatio: 0.9,
      weightTransferFactor: 0.16,
      powerOversteerFactor: 0.2,
      handbrakeBite: 0.34,
      counterSteerStrength: 0.64,
      yawDamping: 5.5,
      maxDriftAngleDeg: 18,
      driftThresholdDeg: 9,
    };
  }
  if (driveType === 'AWD') {
    return {
      rearGripFactor: 0.98,
      slipPeakDeg: 9.5,
      postPeakGripRatio: 0.83,
      weightTransferFactor: 0.28,
      powerOversteerFactor: 0.48,
      handbrakeBite: THREE.MathUtils.clamp(driftSlipFactor * 1.65, 0.35, 0.78),
      counterSteerStrength: 0.48,
      yawDamping: 3.85,
      maxDriftAngleDeg: 44,
      driftThresholdDeg: 11,
    };
  }
  if (driveType === 'FWD') {
    return {
      rearGripFactor: 1.04,
      slipPeakDeg: 8.5,
      postPeakGripRatio: 0.84,
      weightTransferFactor: 0.3,
      powerOversteerFactor: 0.12,
      handbrakeBite: THREE.MathUtils.clamp(driftSlipFactor * 1.75, 0.4, 0.82),
      counterSteerStrength: 0.45,
      yawDamping: 4.1,
      maxDriftAngleDeg: 38,
      driftThresholdDeg: 11,
    };
  }
  // RWD sports / drift coupe default
  return {
    rearGripFactor: 0.92,
    slipPeakDeg: 8.5,
    postPeakGripRatio: 0.76,
    weightTransferFactor: 0.34,
    powerOversteerFactor: 0.78,
    handbrakeBite: THREE.MathUtils.clamp(driftSlipFactor * 1.75, 0.4, 0.82),
    counterSteerStrength: 0.55,
    yawDamping: 3.1,
    maxDriftAngleDeg: 56,
    driftThresholdDeg: 11,
  };
}

/**
 * C1-smooth Simplified Pacejka Lateral Tire Curve:
 * - Linear high cornering stiffness for crisp normal grip driving (0 -> slipPeakRad)
 * - Exact normalized peak 1.0 at `|alpha| = slipPeakRad` with zero slope discontinuity
 * - Smooth progressive breakaway onto `postPeakGripRatio` plateau for controllable drifts,
 *   recovering grip organically as slip angle unwinds.
 */
function samplePacejkaLateral(
  slipAngleRad: number,
  slipPeakRad: number,
  postPeakGripRatio: number,
): number {
  const sign = slipAngleRad >= 0 ? 1 : -1;
  const x = Math.abs(slipAngleRad) / Math.max(slipPeakRad, 0.035);

  if (x <= 1.0) {
    // Rounded high-stiffness Pacejka rise hitting exact 1.0 at x = 1.0 with f'(1) = 0
    const shaped = x / (1 + 0.18 * x * (1 - x));
    return sign * Math.sin(shaped * Math.PI * 0.5);
  }

  // Smooth bell transition onto the sustained drift grip plateau (f(1) = 1, f'(1) = 0)
  const excess = x - 1.0;
  const decay = 1 / (1 + 0.62 * Math.pow(excess, 1.65));
  const mag = postPeakGripRatio + (1 - postPeakGripRatio) * decay;
  return sign * mag;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / Math.max(edge1 - edge0, 1e-5), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Responsive simcade vehicle dynamics driven strictly by VehicleConfig.
 * Combines gear-ratio torque delivery & automatic shifting with a 2-axle Pacejka slip-angle
 * tire model, longitudinal weight transfer, friction-circle power oversteer, progressive
 * handbrake bite, and counter-steer assist + yaw damping.
 */
export class VehiclePhysics {
  private readonly config: VehicleConfig;
  private readonly driftProfile: VehicleDriftProfile;
  private groundSampler: GroundHeightSampler | null = null;

  private readonly state: VehiclePhysicsState;
  private readonly prevPosition = new THREE.Vector3(0, 0, 0);
  private prevHeading = 0;
  private readonly isMotorcycle: boolean;
  private readonly halfTrackWidth: number;
  private smoothedSurfaceGrip = 1.0;
  private smoothedRollingMult = 1.0;
  private smoothedSteerInput = 0;
  private smoothedLonG = 0;
  private smoothedHandbrake = 0;
  private rearDriveSlipRatio = 0;
  private shiftCutTimer = 0;
  private shiftCooldown = 0;
  private pendingGearChanged = false;
  private prevForwardSpeed = 0;
  private prevLateralSpeed = 0;
  private revLimiterPhase = 0;

  constructor(config: VehicleConfig) {
    this.config = config;
    const phys = config.physics;
    this.isMotorcycle = Boolean(phys.maxLeanAngleDeg && phys.maxLeanAngleDeg > 0);
    this.halfTrackWidth = this.isMotorcycle
      ? 0
      : Math.max(0.58, config.model.dimensions.width * 0.42);
    this.driftProfile =
      phys.driftProfile ??
      resolveDefaultDriftProfile(
        phys.driveType,
        phys.driftSlipFactor,
        this.isMotorcycle,
      );

    this.state = {
      position: new THREE.Vector3(0, 0, 0),
      velocity: new THREE.Vector3(0, 0, 0),
      heading: 0,
      yawRate: 0,
      forwardSpeed: 0,
      lateralSpeed: 0,
      speedKmh: 0,
      rpm: phys.idleRpm,
      maxRpm: phys.redlineRpm,
      gear: 1,
      gearDisplay: '1',
      throttle: 0,
      brake: 0,
      handbrake: false,
      isBraking: false,
      steerAngle: 0,
      wheelSpinAngle: 0,
      slipAngle: 0,
      driftAngle: 0,
      rearLoadRatio: 0.5,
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
    this.prevPosition.x += dx;
    this.prevPosition.y += dy;
    this.prevPosition.z += dz;
  }

  /** Zero-GC interpolated pose between previous and current fixed physics step for smooth 60/120 Hz rendering. */
  public copyInterpolatedPose(alpha: number, outPosition: THREE.Vector3): number {
    const t = THREE.MathUtils.clamp(alpha, 0, 1);
    outPosition.lerpVectors(this.prevPosition, this.state.position, t);
    let delta = this.state.heading - this.prevHeading;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    return this.prevHeading + delta * t;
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
    this.state.driftAngle = 0;
    this.state.rearLoadRatio = 0.5;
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
      // Right-hand rule around +Z: higher right side (+X) rotates +Z (leans left)
      this.state.roadRollAngle = this.isMotorcycle
        ? 0
        : THREE.MathUtils.clamp(Math.atan(slopeLat), -0.28, 0.28);
    } else {
      this.state.roadPitchAngle = 0;
      this.state.roadRollAngle = 0;
      this.state.surface = 'asphalt';
      this.state.inTunnel = false;
    }
    this.prevPosition.copy(this.state.position);
    this.prevHeading = this.state.heading;
    this.smoothedSurfaceGrip =
      this.state.surface === 'grass' ? 0.8 : this.state.surface === 'gravel' ? 0.86 : 1.0;
    this.smoothedRollingMult =
      this.state.surface === 'grass' ? 1.55 : this.state.surface === 'gravel' ? 1.3 : 1.0;
    this.smoothedSteerInput = 0;
    this.smoothedLonG = 0;
    this.smoothedHandbrake = 0;
    this.rearDriveSlipRatio = 0;
    this.revLimiterPhase = 0;
    this.shiftCutTimer = 0;
    this.shiftCooldown = 0;
    this.pendingGearChanged = false;
    this.prevForwardSpeed = 0;
    this.prevLateralSpeed = 0;
  }

  public step(input: Readonly<InputState>, dt: number): void {
    if (dt <= 0) return;
    // Latch pre-step pose for smooth fixed-timestep render interpolation (60/120 Hz zero jitter)
    this.prevPosition.copy(this.state.position);
    this.prevHeading = this.state.heading;

    const phys = this.config.physics;
    const dp = this.driftProfile;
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

    const throttleRate = engineThrottle > this.state.throttle ? 14 : 10;
    this.state.throttle = THREE.MathUtils.lerp(
      this.state.throttle,
      this.shiftCutTimer > 0 ? 0.08 : engineThrottle,
      1 - Math.exp(-throttleRate * dt),
    );
    this.state.brake = brakePedal;
    this.state.handbrake = input.handbrake;
    this.state.isBraking = input.brake > 0.05 || input.handbrake;

    // Progressive handbrake hydraulic buildup & smooth release (no binary grip chop!)
    const hbRate = input.handbrake ? 18.0 : 9.5;
    this.smoothedHandbrake = THREE.MathUtils.lerp(
      this.smoothedHandbrake,
      input.handbrake ? 1.0 : 0.0,
      1 - Math.exp(-hbRate * dt),
    );

    // 3. Automatic Gearbox Shifting (Forward gears)
    // Delay upshift slightly while holding a deep drift so the driver stays locked in the powerband!
    const activeGearRatio = this.getActiveGearRatio();
    const coupledRpm = this.speedToEngineRpm(Math.abs(forwardSpeed), activeGearRatio, wheelRadius);
    const driftHoldUpshiftOffset = this.state.isDrifting ? 260 : 0;

    if (this.state.gear >= 1 && this.shiftCooldown <= 0) {
      const maxGear = phys.gearRatios.length;
      if (
        this.state.gear < maxGear &&
        coupledRpm >= Math.min(phys.upshiftRpm + driftHoldUpshiftOffset, phys.redlineRpm - 90) &&
        engineThrottle > 0.15
      ) {
        this.setGear(this.state.gear + 1, true);
      } else if (
        this.state.gear > 1 &&
        coupledRpm <= phys.downshiftRpm &&
        Math.abs(forwardSpeed) > 1.5
      ) {
        const lowerRatio = phys.gearRatios[this.state.gear - 2];
        const predictedRpm = this.speedToEngineRpm(Math.abs(forwardSpeed), lowerRatio, wheelRadius);
        if (predictedRpm < phys.upshiftRpm * 0.9) {
          this.setGear(this.state.gear - 1, true);
        }
      }
    }

    // 4. Engine RPM Simulation (clutch slip, wheelspin flare during drift, rev-limiter)
    const updatedRatio = this.getActiveGearRatio();
    const groundSpeedForRpm = Math.max(Math.abs(forwardSpeed), absSpeed * 0.88);
    const wheelDrivenRpm = this.speedToEngineRpm(groundSpeedForRpm, updatedRatio, wheelRadius);

    const clutchFactor = THREE.MathUtils.clamp(Math.abs(forwardSpeed) / 4.2, 0, 1);
    const launchRevTarget = phys.idleRpm + engineThrottle * (phys.redlineRpm * 0.42);
    let targetRpm = THREE.MathUtils.lerp(launchRevTarget, wheelDrivenRpm, clutchFactor);

    // Realistic driven-wheel wheelspin RPM flare during rear slip / power drifts
    if (phys.driveType !== 'FWD' && engineThrottle > 0.2) {
      const slipFlare = Math.max(
        this.rearDriveSlipRatio * 780,
        this.state.isDrifting ? 620 : 0,
      );
      targetRpm += engineThrottle * slipFlare;
    }

    targetRpm = THREE.MathUtils.clamp(targetRpm, phys.idleRpm, phys.redlineRpm);

    const rpmLambda =
      this.shiftCutTimer > 0
        ? 9.5
        : targetRpm > this.state.rpm
          ? 13.0
          : 7.5;
    this.state.rpm = THREE.MathUtils.lerp(
      this.state.rpm,
      targetRpm,
      1 - Math.exp(-rpmLambda * dt),
    );

    const atRedline = this.state.rpm >= phys.redlineRpm - 60 && engineThrottle > 0.5;
    let revLimiterCut = 1;
    if (atRedline) {
      this.revLimiterPhase += dt * 42;
      revLimiterCut = Math.sin(this.revLimiterPhase) > 0 ? 1 : 0.15;
    }

    // 5. Longitudinal Forces & Dynamic Fore-Aft Weight Transfer
    // Smooth surface transitions eliminate sudden grip/drag jolts when crossing asphalt <-> gravel <-> grass!
    const activeSurface = this.state.surface;
    const targetSurfaceGrip =
      activeSurface === 'grass' ? 0.80 : activeSurface === 'gravel' ? 0.86 : 1.0;
    const targetRollingMult =
      activeSurface === 'grass' ? 2.25 : activeSurface === 'gravel' ? 1.55 : 1.0;
    const surfaceBlend = 1 - Math.exp(-5.5 * dt);
    this.smoothedSurfaceGrip = THREE.MathUtils.lerp(
      this.smoothedSurfaceGrip,
      targetSurfaceGrip,
      surfaceBlend,
    );
    this.smoothedRollingMult = THREE.MathUtils.lerp(
      this.smoothedRollingMult,
      targetRollingMult,
      surfaceBlend,
    );
    const surfaceGripMult = this.smoothedSurfaceGrip;
    const surfaceRollingMult = this.smoothedRollingMult;

    const torqueMult = this.sampleTorqueCurve(this.state.rpm);
    const effectiveThrottle = this.shiftCutTimer > 0 ? 0 : engineThrottle * revLimiterCut;
    const engineTorque = phys.maxTorque * torqueMult * effectiveThrottle;

    const totalRatio = updatedRatio * phys.finalDrive;
    const rawDriveForce = (engineTorque * totalRatio * DRIVETRAIN_EFFICIENCY) / wheelRadius;
    const maxLongitudinalTraction = phys.grip * surfaceGripMult * phys.mass * GRAVITY * 1.15;
    const driveSign = this.state.gear === -1 ? -1 : 1;
    let longitudinalForce = Math.min(rawDriveForce, maxLongitudinalTraction) * driveSign;

    // Reverse speed cap (~55 km/h)
    if (this.state.gear === -1 && forwardSpeed < -15.5 && longitudinalForce < 0) {
      longitudinalForce = 0;
    }

    // Stronger lift-off engine braking at high RPM so lifting throttle mid-corner shifts weight forward!
    if (engineThrottle < 0.06 && Math.abs(forwardSpeed) > 0.3) {
      const rpmFrac = this.state.rpm / Math.max(phys.redlineRpm, 1);
      const engineBrake = (0.018 + rpmFrac * 0.058) * phys.mass * GRAVITY;
      longitudinalForce -= Math.sign(forwardSpeed) * engineBrake;
    }

    // Service brakes & progressive handbrake rear drag
    if (brakePedal > 0.01 && Math.abs(forwardSpeed) > 0.05) {
      longitudinalForce -= Math.sign(forwardSpeed) * phys.brakeForce * brakePedal;
    }
    if (this.smoothedHandbrake > 0.02 && Math.abs(forwardSpeed) > 0.1) {
      longitudinalForce -=
        Math.sign(forwardSpeed) * phys.brakeForce * 0.36 * this.smoothedHandbrake;
    }

    // Aerodynamic drag, surface rolling resistance & road slope gravity
    const aeroDrag =
      0.5 *
      AIR_DENSITY *
      phys.dragCoeff *
      FRONTAL_AREA_ESTIMATE *
      forwardSpeed *
      Math.abs(forwardSpeed);
    const rollingDrag =
      phys.rollingResistance * surfaceRollingMult * phys.mass * GRAVITY * Math.sign(forwardSpeed);
    if (Math.abs(forwardSpeed) > 0.05) {
      longitudinalForce -= aeroDrag + rollingDrag;
      // Progressive soft grass/gravel viscous drag so off-road trims high speed naturally without slamming brakes
      const offroadFactor = THREE.MathUtils.clamp((surfaceRollingMult - 1.0) / 1.25, 0, 1);
      if (offroadFactor > 0.01) {
        longitudinalForce -= offroadFactor * phys.mass * forwardSpeed * 0.075;
      }
    }
    if (this.groundSampler && Math.abs(this.state.roadPitchAngle) > 0.004) {
      longitudinalForce -= Math.sin(this.state.roadPitchAngle) * phys.mass * GRAVITY * 0.65;
    }

    const forwardAccel = longitudinalForce / phys.mass;

    // Smooth longitudinal G-force for fore-aft Weight Transfer (negative = braking/lift-off -> front load up, rear load down!)
    const instantLonG = THREE.MathUtils.clamp(forwardAccel / GRAVITY, -1.35, 1.15);
    this.smoothedLonG = THREE.MathUtils.lerp(
      this.smoothedLonG,
      instantLonG,
      1 - Math.exp(-15.0 * dt),
    );

    const staticFrontShare = phys.driveType === 'AWD' ? 0.54 : 0.52;
    const loadShift = THREE.MathUtils.clamp(
      -this.smoothedLonG * dp.weightTransferFactor,
      -0.22,
      0.26,
    );
    const frontLoadRatio = THREE.MathUtils.clamp(staticFrontShare + loadShift, 0.28, 0.78);
    const rearLoadRatio = 1.0 - frontLoadRatio;
    this.state.rearLoadRatio = rearLoadRatio;

    // 6. Speed-Sensitive Steering + Drift Counter-Steer Assist
    const currentBeta =
      absSpeed > 1.2 ? Math.atan2(lateralSpeed, Math.max(Math.abs(forwardSpeed), 1.2)) : 0;
    const absBetaDeg = THREE.MathUtils.radToDeg(Math.abs(currentBeta));

    // Faster steering rack response when actively counter-steering or catching transitions
    const isCounterSteeringInput = input.steer * currentBeta < -0.02;
    const steerSmoothRate = isCounterSteeringInput
      ? 15.5
      : Math.abs(input.steer) > 0.01
        ? 9.5
        : 12.5;
    this.smoothedSteerInput = THREE.MathUtils.lerp(
      this.smoothedSteerInput,
      input.steer,
      1 - Math.exp(-steerSmoothRate * dt),
    );

    const maxSteerRad = THREE.MathUtils.degToRad(phys.maxSteerAngleDeg);
    const speedNorm = absSpeed / 26;
    const baseSpeedSens = Math.max(
      phys.highSpeedSteerFactor,
      1 / (1 + Math.pow(speedNorm, 1.55)),
    );

    // Unlock full opposite-lock steering angle during active drifts so high-speed 45° slides can be caught!
    const slideLockUnlock =
      forwardSpeed > 4.0 ? smoothstep(6.0, 26.0, absBetaDeg) : 0;
    const effectiveSteerLimit =
      maxSteerRad * THREE.MathUtils.lerp(baseSpeedSens, 1.0, slideLockUnlock * 0.88);

    const driverSteerRad = this.smoothedSteerInput * effectiveSteerLimit;

    // Counter-Steer Assist: gently blends front wheels toward velocity vector (-currentBeta) during slides
    // while yielding smoothly whenever the driver actively steers deeper into initiation.
    let finalSteerRad = driverSteerRad;
    if (forwardSpeed > 4.2 && absBetaDeg > 5.0 && dp.counterSteerStrength > 0.001) {
      const assistActivation = smoothstep(5.0, 18.0, absBetaDeg);
      const idealCounterSteer = THREE.MathUtils.clamp(
        -currentBeta * 0.92,
        -maxSteerRad,
        maxSteerRad,
      );
      // Reduce assist if driver intentionally steers INTO the turn (same sign as tail swing: driverSteer * currentBeta > 0)
      const initiatingIntoTurn =
        driverSteerRad * currentBeta > 0.01
          ? THREE.MathUtils.clamp(1.0 - Math.abs(this.smoothedSteerInput) * 0.72, 0.22, 1.0)
          : 1.0;
      const assistWeight =
        dp.counterSteerStrength * assistActivation * initiatingIntoTurn;

      finalSteerRad = THREE.MathUtils.clamp(
        driverSteerRad + (idealCounterSteer - driverSteerRad) * assistWeight,
        -maxSteerRad,
        maxSteerRad,
      );
    }
    this.state.steerAngle = finalSteerRad;

    // 7. Two-Axle Pacejka Tire Model + Friction Circle + Progressive Yaw Damping
    // Smoothly blend from kinematic low-speed Ackermann (0..22 km/h & reverse) into full dynamic Pacejka above 22 km/h
    const dynBlend = forwardSpeed > 2.0 ? smoothstep(2.0, 6.2, forwardSpeed) : 0;

    let yawRate = this.state.yawRate;

    // Integrate longitudinal base acceleration first
    let nextForwardSpeed = forwardSpeed + forwardAccel * dt;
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

    if (dynBlend <= 0.001) {
      // Crisp low-speed / parking / reverse kinematic handling
      this.rearDriveSlipRatio = 0;
      const speedSteerFactor = THREE.MathUtils.clamp(Math.abs(forwardSpeed) / 1.4, 0, 1);
      let kinYawRate = 0;
      if (speedSteerFactor > 0.001) {
        const effFwd = Math.sign(forwardSpeed) * Math.max(Math.abs(forwardSpeed), 1.4);
        kinYawRate =
          (effFwd / phys.wheelbase) * Math.tan(this.state.steerAngle) * speedSteerFactor;
      }
      yawRate = THREE.MathUtils.lerp(yawRate, kinYawRate, 1 - Math.exp(-10.0 * dt));
      lateralSpeed = THREE.MathUtils.lerp(lateralSpeed, 0, 1 - Math.exp(-10.5 * dt));
      this.state.yawRate = yawRate;
      this.state.heading += yawRate * dt;
    } else {
      // 2 internal substeps (~120-240 Hz) guarantee rock-solid explicit tire integration at all frame rates
      const subSteps = 2;
      const subDt = dt / subSteps;

      const halfFront = phys.wheelbase * (1.0 - staticFrontShare);
      const halfRear = phys.wheelbase * staticFrontShare;
      const slipPeakRad = THREE.MathUtils.degToRad(dp.slipPeakDeg);
      const maxAngleRad = THREE.MathUtils.degToRad(dp.maxDriftAngleDeg);

      // Rotational yaw inertia I_z = m * k_r^2 (tuned for crisp sports-chassis responsiveness)
      const yawInertia = phys.mass * Math.max(halfFront * halfRear * 0.96, 0.45);

      // Rear drive-wheel longitudinal friction-circle saturation (power oversteer!)
      const rearTorqueShare =
        phys.driveType === 'RWD' ? 1.0 : phys.driveType === 'AWD' ? 0.64 : 0.0;
      const rearMaxNormalForce = Math.max(rearLoadRatio, 0.22) * phys.mass * GRAVITY;
      const rearTirePeakForce =
        rearMaxNormalForce * phys.grip * dp.rearGripFactor * surfaceGripMult * 1.18;
      const rearDriveThrust = Math.max(0, rawDriveForce) * rearTorqueShare;
      const thrustRatio = THREE.MathUtils.clamp(
        (rearDriveThrust / Math.max(rearTirePeakForce, 1)) * dp.powerOversteerFactor,
        0,
        0.96,
      );
      this.rearDriveSlipRatio = thrustRatio;
      // Elliptical friction circle: longitudinal wheelspin smoothly trades away rear lateral grip
      const frictionCircleRearMult = Math.sqrt(Math.max(0.28, 1.0 - thrustRatio * thrustRatio * 0.82));

      // Progressive handbrake rear lateral grip reduction (never snaps front grip!)
      const hbRearMult = 1.0 - this.smoothedHandbrake * dp.handbrakeBite;

      // Front AWD traction vectoring (R35 ATTESA front pull helps claw nose straight under throttle)
      const frontTorqueShare =
        phys.driveType === 'AWD' ? 0.36 : phys.driveType === 'FWD' ? 1.0 : 0.0;
      const clampedDriveForce = Math.min(Math.max(0, rawDriveForce), maxLongitudinalTraction);
      const frontDrivePullForce = clampedDriveForce * frontTorqueShare;

      // Kinematic target for low-speed transition zone (2.0 -> 6.2 m/s)
      const kinStability = 1 / (1 + (absSpeed * absSpeed) / 1150);
      const kinYawTarget =
        (forwardSpeed / phys.wheelbase) * Math.tan(this.state.steerAngle) * kinStability;

      for (let s = 0; s < subSteps; s++) {
        const vSlipRef = Math.max(Math.abs(forwardSpeed), 6.2);

        // Local lateral velocities at front (+a) and rear (-b) axles along +Right vector
        const vyFront = lateralSpeed - halfFront * yawRate;
        const vyRear = lateralSpeed + halfRear * yawRate;

        // Tire slip angles (+alpha => tire sliding +Right relative to wheel heading => force pushes -Right/Left)
        const alphaFront = Math.atan2(vyFront, vSlipRef) + this.state.steerAngle;
        const alphaRear = Math.atan2(vyRear, vSlipRef);

        // Non-linear tire load sensitivity: unloaded axle loses grip slightly faster than loaded axle gains it
        const frontLoadEff = Math.pow(frontLoadRatio * 2.0, 0.86) * 0.5;
        const rearLoadEff = Math.pow(rearLoadRatio * 2.0, 0.92) * 0.5;

        const baseMu = phys.grip * surfaceGripMult * 1.18;
        const frontPeakF = frontLoadEff * phys.mass * GRAVITY * baseMu;
        const rearPeakF =
          rearLoadEff *
          phys.mass *
          GRAVITY *
          baseMu *
          dp.rearGripFactor *
          frictionCircleRearMult *
          hbRearMult;

        // Mild FWD power-understeer when flooring throttle mid-corner
        const fwdUndersteerMult =
          phys.driveType === 'FWD' && engineThrottle > 0.65 ? 0.86 : 1.0;

        // Simplified Pacejka lateral forces along +Right axis
        let fyFront =
          -frontPeakF *
          fwdUndersteerMult *
          samplePacejkaLateral(alphaFront, slipPeakRad, Math.min(dp.postPeakGripRatio + 0.08, 0.94));
        const fyRear =
          -rearPeakF *
          samplePacejkaLateral(alphaRear, slipPeakRad, dp.postPeakGripRatio);

        // Steered front-wheel drive vectoring (AWD / FWD pulls nose in steered direction!)
        if (frontDrivePullForce > 1.0) {
          fyFront -= frontDrivePullForce * Math.sin(this.state.steerAngle) * 0.55;
        }

        // Net yaw moment around CG: front force -Right (<0) produces +CCW/Left yaw torque (-a * Fy_f > 0)
        let yawTorque = -halfFront * fyFront + halfRear * fyRear;

        // Subtle handbrake initiation yaw flick when steering into entry
        if (this.smoothedHandbrake > 0.1 && Math.abs(this.smoothedSteerInput) > 0.12) {
          const entrySpeedScale = THREE.MathUtils.clamp(forwardSpeed / 18.0, 0, 1);
          yawTorque +=
            this.smoothedSteerInput *
            this.smoothedHandbrake *
            dp.handbrakeBite *
            entrySpeedScale *
            phys.mass *
            GRAVITY *
            0.34;
        }

        // Progressive Yaw Damping + Soft Max-Drift-Angle Envelope Governor (prevents uncontrollable 360° spins!)
        const subBeta = Math.atan2(lateralSpeed, vSlipRef);
        const angleRatio = Math.abs(subBeta) / Math.max(maxAngleRad, 0.15);
        const envelopeExcess = Math.max(0, angleRatio - 0.82);
        const envelopeRestoringTorque =
          -Math.sign(subBeta) *
          envelopeExcess *
          envelopeExcess *
          phys.mass *
          GRAVITY *
          2.6;

        const dampingTorque = -yawRate * dp.yawDamping * yawInertia;
        const dynYawAccel = (yawTorque + dampingTorque + envelopeRestoringTorque) / yawInertia;

        if (dynBlend >= 0.999) {
          yawRate += dynYawAccel * subDt;
        } else {
          const dynNextYaw = yawRate + dynYawAccel * subDt;
          const kinNextYaw = THREE.MathUtils.lerp(
            yawRate,
            kinYawTarget,
            1 - Math.exp(-9.0 * subDt),
          );
          yawRate = THREE.MathUtils.lerp(kinNextYaw, dynNextYaw, dynBlend);
        }

        // True rotating-frame Euler velocity integration (dv_x/dt = a_x - r*v_y, dv_y/dt = a_y + r*v_x)
        const latAccel = (fyFront + fyRear) / phys.mass;
        const dynNextVy = lateralSpeed + (latAccel + yawRate * forwardSpeed) * subDt;
        const dynNextVx =
          forwardSpeed +
          (-yawRate * lateralSpeed + frontDrivePullForce * (Math.cos(this.state.steerAngle) - 1) / phys.mass) *
            subDt;

        if (dynBlend >= 0.999) {
          lateralSpeed = dynNextVy;
          forwardSpeed = dynNextVx;
        } else {
          const kinNextVy = THREE.MathUtils.lerp(lateralSpeed, 0, 1 - Math.exp(-9.5 * subDt));
          lateralSpeed = THREE.MathUtils.lerp(kinNextVy, dynNextVy, dynBlend);
          forwardSpeed = THREE.MathUtils.lerp(forwardSpeed, dynNextVx, dynBlend);
        }

        this.state.heading += yawRate * subDt;
      }

      // Natural tire scrub drag during deep sideways slides (keeps drift speed realistic & controllable)
      const absLat = Math.abs(lateralSpeed);
      if (absLat > 1.8 && forwardSpeed > 2.0) {
        const scrubDecel = Math.min(absLat * 0.085, 1.85);
        forwardSpeed = Math.max(0, forwardSpeed - scrubDecel * dt);
      }

      this.state.yawRate = yawRate;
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

      // Invisible Boundary Collider: keep vehicle bodywork safely inside bridge/tunnel/cliff guardrails
      const effMaxLateral =
        ground.maxSafeLateral !== undefined
          ? Math.max(0.5, ground.maxSafeLateral - this.config.model.dimensions.width * 0.45)
          : undefined;
      if (
        effMaxLateral !== undefined &&
        ground.signedLateral !== undefined &&
        ground.roadX !== undefined &&
        ground.roadZ !== undefined &&
        ground.roadRx !== undefined &&
        ground.roadRz !== undefined &&
        Math.abs(ground.signedLateral) > effMaxLateral
      ) {
        const clampedLat =
          Math.sign(ground.signedLateral) * effMaxLateral;
        this.state.position.x = ground.roadX + ground.roadRx * clampedLat;
        this.state.position.z = ground.roadZ + ground.roadRz * clampedLat;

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

      // Open-World Shoreline & Steep Outer Mountain Foot Perimeter Deflector (soft glide, no bouncy trampoline!)
      if (
        ground.boundaryPenetration !== undefined &&
        ground.boundaryPenetration > 0 &&
        ground.boundaryPushX !== undefined &&
        ground.boundaryPushZ !== undefined
      ) {
        const px = ground.boundaryPushX;
        const pz = ground.boundaryPushZ;
        const pen = Math.min(ground.boundaryPenetration * 0.35, 0.9);
        this.state.position.x += px * pen;
        this.state.position.z += pz * pen;

        const vInto = -(this.state.velocity.x * px + this.state.velocity.z * pz);
        if (vInto > 0) {
          this.state.velocity.x += px * vInto * 1.02;
          this.state.velocity.z += pz * vInto * 1.02;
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

      // Multi-point Wheel-Plane Grounding (Zero GC):
      // - Cars (S15 / R35): 4 tire contact points (FL, FR, RL, RR) align tires flush to hills & cambers
      // - Motorcycles (BMW S1000RR): 2 centerline wheel contacts (Front, Rear) with zero side-slope twist
      const halfWB = phys.wheelbase * 0.5;
      const cx = this.state.position.x;
      const cz = this.state.position.z;
      const centerH = ground.height;

      let targetHeight = centerH;
      let targetRoadPitch = 0;
      let targetRoadRoll = 0;

      if (this.isMotorcycle) {
        const hFront = this.sampleSafeWheelHeight(cx + newForwardX * halfWB, cz + newForwardZ * halfWB, centerH);
        const hRear = this.sampleSafeWheelHeight(cx - newForwardX * halfWB, cz - newForwardZ * halfWB, centerH);
        targetHeight = (hFront + hRear) * 0.5;
        targetRoadPitch = THREE.MathUtils.clamp(
          Math.atan((hFront - hRear) / Math.max(phys.wheelbase, 0.5)),
          -0.38,
          0.38,
        );
        targetRoadRoll = 0;
      } else {
        const hw = this.halfTrackWidth;
        const fx = cx + newForwardX * halfWB;
        const fz = cz + newForwardZ * halfWB;
        const rx = cx - newForwardX * halfWB;
        const rz = cz - newForwardZ * halfWB;
        const hFL = this.sampleSafeWheelHeight(fx - newRightX * hw, fz - newRightZ * hw, centerH);
        const hFR = this.sampleSafeWheelHeight(fx + newRightX * hw, fz + newRightZ * hw, centerH);
        const hRL = this.sampleSafeWheelHeight(rx - newRightX * hw, rz - newRightZ * hw, centerH);
        const hRR = this.sampleSafeWheelHeight(rx + newRightX * hw, rz + newRightZ * hw, centerH);

        const hFront = (hFL + hFR) * 0.5;
        const hRear = (hRL + hRR) * 0.5;
        const hLeft = (hFL + hRL) * 0.5;
        const hRight = (hFR + hRR) * 0.5;

        // Keep wheels flush on concave dips and prevent chassis belly clipping convex crests
        targetHeight = Math.max((hFront + hRear) * 0.5, centerH - 0.06);
        targetRoadPitch = THREE.MathUtils.clamp(
          Math.atan((hFront - hRear) / Math.max(phys.wheelbase, 0.5)),
          -0.38,
          0.38,
        );
        // Positive +Z rotation lifts +X (right side) up (leans left) when right wheels sit higher!
        targetRoadRoll = THREE.MathUtils.clamp(
          Math.atan((hRight - hLeft) / Math.max(hw * 2, 0.5)),
          -0.28,
          0.28,
        );
      }

      const isOnRoad = this.state.surface === 'asphalt';
      const yAlpha = 1 - Math.exp(-(isOnRoad ? 24 : 18) * dt);
      const slopeAlpha = 1 - Math.exp(-(isOnRoad ? 14 : 11) * dt);
      this.state.position.y = THREE.MathUtils.lerp(this.state.position.y, targetHeight, yAlpha);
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

    // 9. Derived Telemetry (slipAngle, driftAngle, hysteresis-stabilized isDrifting) & Chassis Pitch/Roll
    this.state.forwardSpeed = forwardSpeed;
    this.state.lateralSpeed = lateralSpeed;
    const newSpeedMps = Math.hypot(forwardSpeed, lateralSpeed);
    this.state.speedKmh = newSpeedMps * 3.6;

    // Spin wheels smoothly (including rear wheelspin boost during throttle drifts)
    const visualWheelSpeed =
      forwardSpeed + (this.state.gear >= 1 ? this.rearDriveSlipRatio * engineThrottle * 8.5 : 0);
    this.state.wheelSpinAngle += (visualWheelSpeed / wheelRadius) * dt;

    this.state.slipAngle =
      newSpeedMps > 1.4 ? Math.atan2(lateralSpeed, Math.max(Math.abs(forwardSpeed), 1.0)) : 0;
    this.state.driftAngle =
      newSpeedMps > 1.4 ? THREE.MathUtils.radToDeg(this.state.slipAngle) : 0;

    const absDriftDeg = Math.abs(this.state.driftAngle);
    const enterDeg = dp.driftThresholdDeg;
    const exitDeg = dp.driftThresholdDeg * 0.72;
    if (this.state.isDrifting) {
      this.state.isDrifting =
        this.state.speedKmh > 14 && forwardSpeed > 2.5 && absDriftDeg >= exitDeg;
    } else {
      this.state.isDrifting =
        this.state.speedKmh > 18 &&
        forwardSpeed > 3.5 &&
        (absDriftDeg >= enterDeg || (this.smoothedHandbrake > 0.5 && Math.abs(lateralSpeed) > 1.8));
    }

    // Smooth suspension squat/dive and cornering body roll (reflects true dynamic weight transfer!)
    const lonAccel = (forwardSpeed - this.prevForwardSpeed) / dt;
    const latAccel = (lateralSpeed - this.prevLateralSpeed) / dt + forwardSpeed * this.state.yawRate;
    this.prevForwardSpeed = forwardSpeed;
    this.prevLateralSpeed = lateralSpeed;

    const targetPitch = THREE.MathUtils.clamp(lonAccel * 0.003, -0.048, 0.048);
    const targetRoll = THREE.MathUtils.clamp(-latAccel * 0.0034, -0.068, 0.068);
    const bodyDamp = 1 - Math.exp(-9 * dt);
    this.state.pitchAngle = THREE.MathUtils.lerp(this.state.pitchAngle, targetPitch, bodyDamp);
    this.state.rollAngle = THREE.MathUtils.lerp(this.state.rollAngle, targetRoll, bodyDamp);
  }

  private sampleSafeWheelHeight(wx: number, wz: number, centerH: number): number {
    if (!this.groundSampler) return centerH;
    const sample = this.groundSampler(wx, wz, centerH);
    return Math.abs(sample.height - centerH) <= 2.2 ? sample.height : centerH;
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
      return 0.58 + 0.42 * (t * (2 - t));
    }
    const t = (rpmNorm - peakNorm) / (1 - peakNorm);
    return 1.0 - 0.18 * (t * t);
  }
}
