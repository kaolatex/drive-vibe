import type { VehicleConfig } from './types';

/**
 * 2020 BMW S1000RR (K67) — 999cc Inline-4 Superbike.
 *
 * Asset pipeline notes:
 * - Model: converted from GTA V `s1000rr.yft` + `s1000rr.ytd` (2020 BMW S1000RR V2.5b),
 *   oriented to -Z forward in real-world meters, seated flush at y = 0, with
 *   BMW M Motorsport livery (`s1k_sign_1`), axle-centered `wheel_f`/`wheel_r` nodes,
 *   separated `s1000rr_headlights`/`s1000rr_taillights`, and Draco + 1K WebP optimized (1.28 MB).
 * - Audio: extracted & pitch-normalized from GTA V `bmws1krreng.awc` (Inline-4 exhaust + engine)
 *   into 3 seamless 48 kHz mono WAV loops (~175 KB total).
 */
export const bmwS1000rr: VehicleConfig = {
  id: 'bike-bmw-s1000rr',
  name: 'BMW S1000RR',
  category: '999CC I4 SUPERBIKE',
  model: {
    path: '/assets/models/bmw_s1000rr.glb',
    scale: 1.0,
    rotationY: 0,
    offsetY: 0,
    wheels: {
      fl: 'wheel_f',
      fr: 'wheel_f',
      rl: 'wheel_r',
      rr: 'wheel_r',
    },
    wheelRadius: 0.315,
    dimensions: {
      width: 0.85,
      height: 1.15,
      length: 2.07,
    },
    hoodCameraOffset: {
      x: 0,
      y: 1.08,
      z: -0.22,
    },
    chaseCameraOffset: {
      distance: 3.1,
      height: 1.38,
    },
  },
  lights: {
    headlights: ['s1000rr_headlights'],
    taillights: ['s1000rr_taillights'],
  },
  physics: {
    mass: 197,
    maxTorque: 115,
    idleRpm: 1350,
    redlineRpm: 14500,
    gearRatios: [2.647, 2.091, 1.727, 1.5, 1.36, 1.261],
    reverseRatio: 3.1,
    finalDrive: 4.55,
    driveType: 'RWD',
    grip: 1.32,
    maxSteerAngleDeg: 28,
    highSpeedSteerFactor: 0.18,
    brakeForce: 2900,
    dragCoeff: 0.16,
    rollingResistance: 0.012,
    wheelbase: 1.44,
    driftSlipFactor: 0.24,
    upshiftRpm: 13900,
    downshiftRpm: 5200,
    maxLeanAngleDeg: 36,
    driftProfile: {
      rearGripFactor: 1.06,
      slipPeakDeg: 7.2,
      postPeakGripRatio: 0.90,
      weightTransferFactor: 0.16,
      powerOversteerFactor: 0.20,
      handbrakeBite: 0.34,
      counterSteerStrength: 0.64,
      yawDamping: 5.5,
      maxDriftAngleDeg: 18,
      driftThresholdDeg: 9,
    },
  },
  audio: {
    samples: {
      idle: '/assets/audio/s1000rr-idle.wav',
      mid: '/assets/audio/s1000rr-mid.wav',
      high: '/assets/audio/s1000rr-high.wav',
    },
    baseRpms: {
      idle: 1350,
      mid: 6500,
      high: 12200,
    },
    hasTurbo: false,
    masterVolume: 0.85,
    cylinders: 4,
  },
};
