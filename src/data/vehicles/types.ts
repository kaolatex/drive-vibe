export type DriveType = 'RWD' | 'FWD' | 'AWD';

export interface WheelMeshNames {
  /** Front-left wheel mesh or node name inside the .glb hierarchy */
  fl: string;
  /** Front-right wheel mesh or node name inside the .glb hierarchy */
  fr: string;
  /** Rear-left wheel mesh or node name inside the .glb hierarchy */
  rl: string;
  /** Rear-right wheel mesh or node name inside the .glb hierarchy */
  rr: string;
}

export interface VehicleLightsConfig {
  /** Mesh or node names for headlights inside the .glb hierarchy */
  headlights?: readonly string[];
  /** Mesh or node names for taillights / brake lights inside the .glb hierarchy */
  taillights?: readonly string[];
}

export interface VehicleModelConfig {
  /** Public URL path to the .glb model (e.g., "/assets/models/test-car.glb") */
  path: string;
  /** Uniform scale applied to the loaded GLTF scene */
  scale: number;
  /** Y-axis orientation offset in radians so the car faces +Z or -Z consistently (forward is -Z in Three.js) */
  rotationY: number;
  /** Optional vertical Y offset to seat the tires flush on the ground plane */
  offsetY?: number;
  /** Wheel node/mesh names to auto-map from the .glb file */
  wheels: WheelMeshNames;
  /** Approximate wheel radius in meters (used for accurate visual wheel spin and placeholder sizing) */
  wheelRadius: number;
  /** Approximate chassis dimensions in meters (used for placeholder box fallback & camera offsets) */
  dimensions: {
    width: number;
    height: number;
    length: number;
  };
  /** Optional hood camera offset in local vehicle coordinates (forward is -Z, up is +Y) */
  hoodCameraOffset?: {
    x: number;
    y: number;
    z: number;
  };
  /** Optional chase camera distance & height override (e.g., closer framing for motorcycles) */
  chaseCameraOffset?: {
    distance: number;
    height: number;
  };
}

export interface VehicleDriftProfile {
  /** Base rear-to-front lateral grip balance (< 1.0 = looser tail, > 1.0 = planted rear) */
  rearGripFactor: number;
  /** Tire slip angle in degrees where lateral Pacejka force reaches peak grip (typically 7° - 11°) */
  slipPeakDeg: number;
  /** Fraction of peak lateral grip retained on the post-peak drift plateau (0.65 - 0.92) */
  postPeakGripRatio: number;
  /** Longitudinal weight-transfer sensitivity on braking / lift-off / acceleration (0.15 - 0.45) */
  weightTransferFactor: number;
  /** Throttle friction-circle rear saturation factor for power-oversteer drifts (0.15 - 0.90) */
  powerOversteerFactor: number;
  /** Handbrake rear lateral grip breakaway bite (0.25 - 0.85) */
  handbrakeBite: number;
  /** Automatic counter-steer assist blending strength to stabilize 25°-55° slides (0.0 - 0.75) */
  counterSteerStrength: number;
  /** Rotational yaw rate damping preventing snap 360° spinouts */
  yawDamping: number;
  /** Soft maximum controllable drift angle in degrees before progressive restoring torque ramps up */
  maxDriftAngleDeg: number;
  /** Minimum drift angle in degrees (above ~18 km/h) to trigger `isDrifting` state */
  driftThresholdDeg: number;
}

export interface VehiclePhysicsConfig {
  /** Vehicle curb mass in kilograms */
  mass: number;
  /** Peak engine torque in Newton-meters */
  maxTorque: number;
  /** Idle engine speed in RPM */
  idleRpm: number;
  /** Maximum engine speed / redline in RPM */
  redlineRpm: number;
  /** Forward gear ratios (1st gear through top gear) */
  gearRatios: readonly number[];
  /** Reverse gear ratio (positive magnitude) */
  reverseRatio: number;
  /** Final drive / differential ratio */
  finalDrive: number;
  /** Drivetrain layout */
  driveType: DriveType;
  /** Lateral tire grip coefficient (typically 0.85 - 1.35) */
  grip: number;
  /** Maximum front wheel steering angle in degrees at low speed */
  maxSteerAngleDeg: number;
  /** High-speed steering sensitivity floor (fraction of maxSteerAngleDeg kept at top speed) */
  highSpeedSteerFactor: number;
  /** Maximum braking deceleration force in Newtons */
  brakeForce: number;
  /** Aerodynamic drag coefficient * frontal area factor */
  dragCoeff: number;
  /** Rolling resistance coefficient */
  rollingResistance: number;
  /** Wheelbase in meters (distance between front and rear axles) */
  wheelbase: number;
  /** Drift / rear slip factor when handbraking or overpowering rear grip (0.2 - 0.8) */
  driftSlipFactor: number;
  /** Automatic upshift RPM threshold */
  upshiftRpm: number;
  /** Automatic downshift RPM threshold */
  downshiftRpm: number;
  /** Optional inward cornering lean angle in degrees for 2-wheel motorcycles (e.g., 34–40°) */
  maxLeanAngleDeg?: number;
  /** Optional Pacejka tire, weight-transfer & counter-steer drift profile (falls back to drivetrain defaults if omitted) */
  driftProfile?: VehicleDriftProfile;
}

export interface VehicleAudioSamples {
  /** Seamless loop recorded around idle RPM */
  idle: string;
  /** Seamless loop recorded around mid-range RPM */
  mid: string;
  /** Seamless loop recorded near redline RPM */
  high: string;
  /** Optional one-shot blow-off valve / turbo flutter sample */
  bov?: string;
}

export interface VehicleAudioBaseRpms {
  idle: number;
  mid: number;
  high: number;
}

export interface VehicleAudioConfig {
  /** Paths to engine audio samples in public/assets/audio/ */
  samples: VehicleAudioSamples;
  /** Native recorded RPM of each loop sample for accurate pitch scaling */
  baseRpms: VehicleAudioBaseRpms;
  /** Enables turbo spool whine & blow-off valve flutter on off-throttle / gear shifts */
  hasTurbo: boolean;
  /** Master gain multiplier for this vehicle (0.0 - 1.5) */
  masterVolume: number;
  /** Cylinder count hint used by the procedural fallback synthesizer */
  cylinders?: number;
}

export interface VehicleConfig {
  /** Unique registry identifier */
  id: string;
  /** Display name shown in HUD / selection */
  name: string;
  /** Optional subtitle / class tag */
  category: string;
  model: VehicleModelConfig;
  /** Optional headlight & taillight mesh/node names inside the .glb for emissive bloom & brake illumination */
  lights?: VehicleLightsConfig;
  physics: VehiclePhysicsConfig;
  audio: VehicleAudioConfig;
}
