import type { VehicleConfig } from './types';

/**
 * Default Starter Vehicle — 90s RWD JDM Turbo Coupe (inspired by Silvia S15 Spec-R).
 *
 * To use a real 3D model and engine audio:
 * 1. Drop your .glb file into `public/assets/models/test-car.glb`
 * 2. Update `model.wheels` to match the exact wheel mesh/node names inside your .glb
 * 3. Drop seamless engine loops into `public/assets/audio/` matching `audio.samples`
 */
export const defaultCar: VehicleConfig = {
  id: 'default-jdm-coupe',
  name: 'S15 SPEC-R',
  category: 'RWD TURBO COUPE',
  model: {
    path: '/assets/models/test-car.glb',
    scale: 1.0,
    rotationY: 0,
    offsetY: 0,
    wheels: {
      fl: 'Wheel_FL',
      fr: 'Wheel_FR',
      rl: 'Wheel_RL',
      rr: 'Wheel_RR',
    },
    wheelRadius: 0.33,
    dimensions: {
      width: 1.72,
      height: 1.28,
      length: 4.44,
    },
    hoodCameraOffset: {
      x: 0,
      y: 1.12,
      z: -0.35,
    },
  },
  lights: {
    headlights: ['Headlight_L', 'Headlight_R'],
    taillights: ['Taillight_L', 'Taillight_R'],
  },
  physics: {
    mass: 1240,
    maxTorque: 310,
    idleRpm: 850,
    redlineRpm: 7500,
    gearRatios: [3.62, 2.2, 1.54, 1.21, 1.0, 0.77],
    reverseRatio: 3.44,
    finalDrive: 3.92,
    driveType: 'RWD',
    grip: 1.08,
    maxSteerAngleDeg: 38,
    highSpeedSteerFactor: 0.28,
    brakeForce: 16500,
    dragCoeff: 0.34,
    rollingResistance: 0.015,
    wheelbase: 2.525,
    driftSlipFactor: 0.42,
    upshiftRpm: 7150,
    downshiftRpm: 2650,
    driftProfile: {
      rearGripFactor: 0.91,
      slipPeakDeg: 8.5,
      postPeakGripRatio: 0.76,
      weightTransferFactor: 0.35,
      powerOversteerFactor: 0.82,
      handbrakeBite: 0.75,
      counterSteerStrength: 0.56,
      yawDamping: 3.05,
      maxDriftAngleDeg: 58,
      driftThresholdDeg: 11,
    },
  },
  audio: {
    samples: {
      idle: '/assets/audio/jdm-idle.wav',
      mid: '/assets/audio/jdm-mid.wav',
      high: '/assets/audio/jdm-high.wav',
      bov: '/assets/audio/turbo-bov.wav',
    },
    baseRpms: {
      idle: 950,
      mid: 3600,
      high: 6600,
    },
    hasTurbo: true,
    masterVolume: 0.75,
    cylinders: 4,
  },
};
