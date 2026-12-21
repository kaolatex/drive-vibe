import type { VehicleConfig } from './types';

/**
 * Nissan GT-R R35 Nismo — AWD Twin-Turbo V6 (VR38DETT).
 *
 * Asset pipeline notes:
 * - Model: converted from `nissan_gtr_r35_nismo.glb` (7.94 MB -> 6.96 MB) to standard glTF 2.0
 *   pbrMetallicRoughness, oriented to -Z forward in meters, seated flush at y = 0, with
 *   4 axle-centered wheel nodes (`Wheel_FL/FR/RL/RR`) and separated `Headlight_Front` / `Taillight_Rear`.
 * - Audio: extracted & pitch-normalized from GTA V `r352sound.awc` (exhaust + engine blend)
 *   into 3 seamless 48 kHz mono WAV loops (~175 KB total).
 */
export const gtrR35: VehicleConfig = {
  id: 'awd-gtr-r35',
  name: 'R35 NISMO',
  category: 'AWD TWIN-TURBO V6',
  model: {
    path: '/assets/models/nissan_gtr_r35_nismo_ready.glb',
    scale: 1.0,
    rotationY: 0,
    offsetY: 0,
    wheels: {
      fl: 'Wheel_FL',
      fr: 'Wheel_FR',
      rl: 'Wheel_RL',
      rr: 'Wheel_RR',
    },
    wheelRadius: 0.3614,
    dimensions: {
      width: 2.042,
      height: 1.389,
      length: 4.695,
    },
    hoodCameraOffset: {
      x: 0,
      y: 1.18,
      z: -0.45,
    },
  },
  lights: {
    headlights: ['Headlight_Front', 'Headlight_Trim'],
    taillights: ['Taillight_Rear'],
  },
  physics: {
    mass: 1720,
    maxTorque: 652,
    idleRpm: 850,
    redlineRpm: 7100,
    gearRatios: [4.056, 2.301, 1.595, 1.248, 1.001, 0.796],
    reverseRatio: 3.383,
    finalDrive: 3.7,
    driveType: 'AWD',
    grip: 1.26,
    maxSteerAngleDeg: 32,
    highSpeedSteerFactor: 0.22,
    brakeForce: 23000,
    dragCoeff: 0.26,
    rollingResistance: 0.014,
    wheelbase: 2.784,
    driftSlipFactor: 0.36,
    upshiftRpm: 6850,
    downshiftRpm: 2450,
    driftProfile: {
      rearGripFactor: 0.98,
      slipPeakDeg: 9.5,
      postPeakGripRatio: 0.83,
      weightTransferFactor: 0.28,
      powerOversteerFactor: 0.48,
      handbrakeBite: 0.62,
      counterSteerStrength: 0.48,
      yawDamping: 3.85,
      maxDriftAngleDeg: 44,
      driftThresholdDeg: 11,
    },
  },
  audio: {
    samples: {
      idle: '/assets/audio/gtr-idle.wav',
      mid: '/assets/audio/gtr-mid.wav',
      high: '/assets/audio/gtr-high.wav',
    },
    baseRpms: {
      idle: 850,
      mid: 3400,
      high: 6150,
    },
    hasTurbo: true,
    masterVolume: 0.85,
    cylinders: 6,
  },
};
