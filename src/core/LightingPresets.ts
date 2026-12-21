export type LightingPresetId = 'day' | 'morning' | 'sunset';

export interface SkyShaderSettings {
  readonly turbidity: number;
  readonly rayleigh: number;
  readonly mieCoefficient: number;
  readonly mieDirectionalG: number;
}

export interface LightingPreset {
  readonly id: LightingPresetId;
  readonly label: string;
  /** High-Definition 4K sRGB equirectangular sky dome texture in `public/sky/` */
  readonly skyTexturePath: string;
  readonly skyBackgroundIntensity: number;
  readonly skyEnvironmentIntensity: number;
  /** Three.js `Sky` physical atmosphere fallback if the HD sky texture is unavailable */
  readonly skyShader: SkyShaderSettings;
  /** Offset from shadow focus target toward the sun (aligned to the exact sun disc in each HD sky) */
  readonly sunOffset: readonly [number, number, number];
  readonly sunColor: number;
  readonly sunIntensity: number;
  readonly hemiSkyColor: number;
  readonly hemiGroundColor: number;
  readonly hemiIntensity: number;
  readonly fogColor: number;
  readonly fogDensity: number;
  readonly exposure: number;
  readonly bloom: {
    readonly strength: number;
    readonly radius: number;
    readonly threshold: number;
  };
  readonly grade: {
    readonly vignette: number;
    readonly contrast: number;
    readonly saturation: number;
    readonly shadowTint: readonly [number, number, number];
    readonly highlightTint: readonly [number, number, number];
  };
  readonly water: {
    readonly deepColor: number;
    readonly shallowColor: number;
    readonly skyZenithColor: number;
    readonly skyHorizonColor: number;
    readonly sunColor: number;
  };
  /** Emissive intensity applied live to roadside streetlight bulbs */
  readonly streetLampEmissiveIntensity: number;
}

export const LIGHTING_PRESET_ORDER: readonly LightingPresetId[] = ['day', 'morning', 'sunset'];

export const DEFAULT_LIGHTING_PRESET_ID: LightingPresetId = 'day';

export const LIGHTING_PRESETS: Record<LightingPresetId, LightingPreset> = {
  day: {
    id: 'day',
    label: 'DAY',
    skyTexturePath: '/sky/day.jpg',
    skyBackgroundIntensity: 1.02,
    skyEnvironmentIntensity: 1.18,
    skyShader: {
      turbidity: 2.2,
      rayleigh: 1.3,
      mieCoefficient: 0.004,
      mieDirectionalG: 0.78,
    },
    // Aligned to the exact sun position in `public/sky/day.jpg`
    sunOffset: [51, 72, 48],
    sunColor: 0xfff5e4,
    sunIntensity: 3.15,
    hemiSkyColor: 0x72b6ff,
    hemiGroundColor: 0x5c4f3a,
    hemiIntensity: 0.56,
    fogColor: 0x9ec6e8,
    fogDensity: 0.00042,
    exposure: 0.96,
    bloom: {
      strength: 0.20,
      radius: 0.26,
      threshold: 1.55,
    },
    grade: {
      vignette: 0.14,
      contrast: 1.07,
      saturation: 1.12,
      shadowTint: [0.0, 0.002, 0.008],
      highlightTint: [0.012, 0.008, -0.004],
    },
    water: {
      deepColor: 0x1a5b73,
      shallowColor: 0x3b8696,
      skyZenithColor: 0x2c6eb8,
      skyHorizonColor: 0xb6d0e6,
      sunColor: 0xfff8e6,
    },
    streetLampEmissiveIntensity: 0.06,
  },

  morning: {
    id: 'morning',
    label: 'MORNING',
    skyTexturePath: '/sky/morning.jpg',
    skyBackgroundIntensity: 0.98,
    skyEnvironmentIntensity: 1.14,
    skyShader: {
      turbidity: 5.2,
      rayleigh: 2.0,
      mieCoefficient: 0.006,
      mieDirectionalG: 0.84,
    },
    // Aligned to the exact Eastern sunrise disc in `public/sky/morning.jpg`
    sunOffset: [96, 18, -14],
    sunColor: 0xffcb86,
    sunIntensity: 2.9,
    hemiSkyColor: 0x90bff0,
    hemiGroundColor: 0x584634,
    hemiIntensity: 0.44,
    fogColor: 0xd6bfa8,
    fogDensity: 0.00052,
    exposure: 0.95,
    bloom: {
      strength: 0.24,
      radius: 0.30,
      threshold: 1.48,
    },
    grade: {
      vignette: 0.18,
      contrast: 1.07,
      saturation: 1.11,
      shadowTint: [-0.003, 0.0, 0.012],
      highlightTint: [0.02, 0.012, -0.008],
    },
    water: {
      deepColor: 0x164c64,
      shallowColor: 0x357a8a,
      skyZenithColor: 0x4578b8,
      skyHorizonColor: 0xdccbb8,
      sunColor: 0xffe2ab,
    },
    streetLampEmissiveIntensity: 0.55,
  },

  sunset: {
    id: 'sunset',
    label: 'SUNSET',
    skyTexturePath: '/sky/sunset.jpg',
    skyBackgroundIntensity: 0.98,
    skyEnvironmentIntensity: 1.16,
    skyShader: {
      turbidity: 9.0,
      rayleigh: 3.0,
      mieCoefficient: 0.009,
      mieDirectionalG: 0.88,
    },
    // Aligned directly to the glowing fiery orange sun setting over Bangsaen Sea in `public/sky/sunset.jpg`
    sunOffset: [-92, 16, 36],
    sunColor: 0xff873e,
    sunIntensity: 3.1,
    hemiSkyColor: 0x6273b8,
    hemiGroundColor: 0x453124,
    hemiIntensity: 0.36,
    fogColor: 0xc8825d,
    fogDensity: 0.00058,
    exposure: 0.92,
    bloom: {
      strength: 0.28,
      radius: 0.32,
      threshold: 1.42,
    },
    grade: {
      vignette: 0.24,
      contrast: 1.08,
      saturation: 1.13,
      shadowTint: [-0.01, -0.004, 0.022],
      highlightTint: [0.03, 0.012, -0.016],
    },
    water: {
      deepColor: 0x12324c,
      shallowColor: 0x2b5d74,
      skyZenithColor: 0x3a4c8a,
      skyHorizonColor: 0xd99068,
      sunColor: 0xffa85c,
    },
    streetLampEmissiveIntensity: 2.45,
  },
};

export interface SunCycleKeyframe {
  readonly phase: number;
  /** Sun elevation angle above horizon in degrees (0° = horizon, 90° = zenith) */
  readonly elevationDeg: number;
  /** Sun compass azimuth in degrees (0° = +Z South, 90° = +X East, -90° = -X West) */
  readonly azimuthDeg: number;
  readonly sunColor: number;
  readonly sunIntensity: number;
  readonly hemiSkyColor: number;
  readonly hemiGroundColor: number;
  readonly hemiIntensity: number;
  readonly fogColor: number;
  readonly fogDensity: number;
  readonly exposure: number;
  readonly envIntensity: number;
  readonly bloomStrength: number;
  readonly bloomThreshold: number;
  readonly bloomRadius: number;
  readonly gradeContrast: number;
  readonly gradeSaturation: number;
  readonly gradeVibrance: number;
  readonly gradeVignette: number;
  readonly shadowTint: readonly [number, number, number];
  readonly highlightTint: readonly [number, number, number];
  readonly turbidity: number;
  readonly rayleigh: number;
  readonly mieCoefficient: number;
  readonly mieDirectionalG: number;
  readonly azureBlend: number;
  readonly twilightFactor: number;
  readonly nightGlow: number;
}

/** Pre-allocated mutable output struct for Zero-GC per-frame sun cycle evaluation. */
export interface SunCycleState {
  phase: number;
  elevationDeg: number;
  azimuthDeg: number;
  sunDirX: number;
  sunDirY: number;
  sunDirZ: number;
  sunColor: number;
  sunIntensity: number;
  hemiSkyColor: number;
  hemiGroundColor: number;
  hemiIntensity: number;
  fogColor: number;
  fogDensity: number;
  exposure: number;
  envIntensity: number;
  bloomStrength: number;
  bloomThreshold: number;
  bloomRadius: number;
  gradeContrast: number;
  gradeSaturation: number;
  gradeVibrance: number;
  gradeVignette: number;
  shadowTintR: number;
  shadowTintG: number;
  shadowTintB: number;
  highlightTintR: number;
  highlightTintG: number;
  highlightTintB: number;
  turbidity: number;
  rayleigh: number;
  mieCoefficient: number;
  mieDirectionalG: number;
  azureBlend: number;
  twilightFactor: number;
  nightGlow: number;
}

export const SUN_CYCLE_DURATION_SEC = 135;

/**
 * Single Source of Truth for the physical Sun Cycle (Midday -> Golden Sunset -> Blue-Hour Twilight -> Sunrise).
 * Key-to-Fill balance keeps directional sunlight crisp and dominant while HemisphereLight provides subtle
 * sky-vs-ground bounce without washing out shadows.
 */
export const SUN_CYCLE_KEYFRAMES: readonly SunCycleKeyframe[] = [
  // 0.00 — Crisp Midday (High warm-white sun, deep azure sky fill, crisp shadow contrast)
  {
    phase: 0.0,
    elevationDeg: 40,
    azimuthDeg: 52,
    sunColor: 0xfff5e4,
    sunIntensity: 3.55,
    hemiSkyColor: 0x5ca8ff,
    hemiGroundColor: 0x334726,
    hemiIntensity: 0.46,
    fogColor: 0x99cbf2,
    fogDensity: 0.00018,
    exposure: 0.92,
    envIntensity: 0.84,
    bloomStrength: 0.16,
    bloomThreshold: 1.78,
    bloomRadius: 0.24,
    gradeContrast: 1.08,
    gradeSaturation: 1.06,
    gradeVibrance: 0.16,
    gradeVignette: 0.12,
    shadowTint: [-0.005, 0.002, 0.015],
    highlightTint: [0.014, 0.009, -0.004],
    turbidity: 2.0,
    rayleigh: 2.25,
    mieCoefficient: 0.0042,
    mieDirectionalG: 0.78,
    azureBlend: 0.68,
    twilightFactor: 0.0,
    nightGlow: 0.0,
  },
  // 0.28 — Golden Sunset (Low fiery orange sun, cool blue-violet shadow fill)
  {
    phase: 0.28,
    elevationDeg: 11,
    azimuthDeg: -66,
    sunColor: 0xff873e,
    sunIntensity: 3.05,
    hemiSkyColor: 0x6273b8,
    hemiGroundColor: 0x453124,
    hemiIntensity: 0.34,
    fogColor: 0xc8825d,
    fogDensity: 0.00028,
    exposure: 0.90,
    envIntensity: 0.56,
    bloomStrength: 0.26,
    bloomThreshold: 1.44,
    bloomRadius: 0.30,
    gradeContrast: 1.10,
    gradeSaturation: 1.08,
    gradeVibrance: 0.18,
    gradeVignette: 0.20,
    shadowTint: [-0.012, -0.003, 0.026],
    highlightTint: [0.032, 0.014, -0.016],
    turbidity: 8.8,
    rayleigh: 3.1,
    mieCoefficient: 0.0095,
    mieDirectionalG: 0.86,
    azureBlend: 0.08,
    twilightFactor: 0.18,
    nightGlow: 0.78,
  },
  // 0.50 — Blue-Hour Twilight (Low violet-blue rim glow, headlights & tunnel lights stand out)
  {
    phase: 0.50,
    elevationDeg: 7,
    azimuthDeg: -152,
    sunColor: 0x7ba0e8,
    sunIntensity: 0.95,
    hemiSkyColor: 0x283e78,
    hemiGroundColor: 0x161f18,
    hemiIntensity: 0.28,
    fogColor: 0x263963,
    fogDensity: 0.00031,
    exposure: 0.88,
    envIntensity: 0.36,
    bloomStrength: 0.32,
    bloomThreshold: 1.38,
    bloomRadius: 0.32,
    gradeContrast: 1.07,
    gradeSaturation: 1.05,
    gradeVibrance: 0.12,
    gradeVignette: 0.24,
    shadowTint: [-0.008, 0.002, 0.028],
    highlightTint: [0.006, 0.008, 0.018],
    turbidity: 4.4,
    rayleigh: 2.7,
    mieCoefficient: 0.0045,
    mieDirectionalG: 0.78,
    azureBlend: 0.04,
    twilightFactor: 0.72,
    nightGlow: 1.0,
  },
  // 0.75 — Morning Sunrise (Crisp rose-gold eastern sun, clean pale-blue fill)
  {
    phase: 0.75,
    elevationDeg: 17,
    azimuthDeg: 98,
    sunColor: 0xffca84,
    sunIntensity: 2.9,
    hemiSkyColor: 0x8fc0f0,
    hemiGroundColor: 0x48402e,
    hemiIntensity: 0.40,
    fogColor: 0xd6bfa8,
    fogDensity: 0.00025,
    exposure: 0.93,
    envIntensity: 0.70,
    bloomStrength: 0.20,
    bloomThreshold: 1.54,
    bloomRadius: 0.28,
    gradeContrast: 1.08,
    gradeSaturation: 1.07,
    gradeVibrance: 0.15,
    gradeVignette: 0.16,
    shadowTint: [-0.004, 0.001, 0.016],
    highlightTint: [0.022, 0.012, -0.008],
    turbidity: 5.4,
    rayleigh: 2.05,
    mieCoefficient: 0.0068,
    mieDirectionalG: 0.82,
    azureBlend: 0.28,
    twilightFactor: 0.04,
    nightGlow: 0.24,
  },
];

export function createSunCycleState(): SunCycleState {
  return {
    phase: 0,
    elevationDeg: 40,
    azimuthDeg: 52,
    sunDirX: 0.60,
    sunDirY: 0.64,
    sunDirZ: 0.47,
    sunColor: 0xfff5e4,
    sunIntensity: 3.55,
    hemiSkyColor: 0x5ca8ff,
    hemiGroundColor: 0x334726,
    hemiIntensity: 0.46,
    fogColor: 0x99cbf2,
    fogDensity: 0.00018,
    exposure: 0.92,
    envIntensity: 0.84,
    bloomStrength: 0.16,
    bloomThreshold: 1.78,
    bloomRadius: 0.24,
    gradeContrast: 1.08,
    gradeSaturation: 1.06,
    gradeVibrance: 0.16,
    gradeVignette: 0.12,
    shadowTintR: -0.005,
    shadowTintG: 0.002,
    shadowTintB: 0.015,
    highlightTintR: 0.014,
    highlightTintG: 0.009,
    highlightTintB: -0.004,
    turbidity: 2.0,
    rayleigh: 2.25,
    mieCoefficient: 0.0042,
    mieDirectionalG: 0.78,
    azureBlend: 0.68,
    twilightFactor: 0.0,
    nightGlow: 0.0,
  };
}

function lerpScalar(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngleDeg(a: number, b: number, t: number): number {
  let delta = ((b - a + 540) % 360) - 180;
  if (delta < -180) delta += 360;
  return a + delta * t;
}

function lerpHexColor(hexA: number, hexB: number, t: number): number {
  const ar = (hexA >> 16) & 0xff;
  const ag = (hexA >> 8) & 0xff;
  const ab = hexA & 0xff;
  const br = (hexB >> 16) & 0xff;
  const bg = (hexB >> 8) & 0xff;
  const bb = hexB & 0xff;
  const r = Math.round(lerpScalar(ar, br, t));
  const g = Math.round(lerpScalar(ag, bg, t));
  const b = Math.round(lerpScalar(ab, bb, t));
  return (r << 16) | (g << 8) | b;
}

/**
 * Zero-GC Sun Cycle evaluator: computes exact sun elevation, azimuth, normalized `sunDirection`
 * vector, color temperature, key/fill intensities, fog horizon color, and sky scattering uniforms
 * from a single normalized Time-of-Day phase (`[0, 1)`).
 */
export function evaluateSunCycle(phase: number, out: SunCycleState): SunCycleState {
  const wrapped = ((phase % 1) + 1) % 1;
  const frames = SUN_CYCLE_KEYFRAMES;

  let idxA = frames.length - 1;
  let idxB = 0;
  for (let i = 0; i < frames.length; i++) {
    const next = (i + 1) % frames.length;
    const pA = frames[i].phase;
    const pB = next === 0 ? 1.0 : frames[next].phase;
    if (wrapped >= pA && wrapped < pB) {
      idxA = i;
      idxB = next;
      break;
    }
  }

  const kfA = frames[idxA];
  const kfB = frames[idxB];
  const startP = kfA.phase;
  const endP = idxB === 0 ? 1.0 : kfB.phase;
  const rawT = Math.min(Math.max((wrapped - startP) / Math.max(1e-4, endP - startP), 0), 1);
  // Quintic smootherstep keeps transitions silky across sunrise, midday, sunset & twilight
  const t = rawT * rawT * rawT * (rawT * (rawT * 6 - 15) + 10);

  const elevDeg = lerpScalar(kfA.elevationDeg, kfB.elevationDeg, t);
  const azimDeg = lerpAngleDeg(kfA.azimuthDeg, kfB.azimuthDeg, t);
  const elevRad = (elevDeg * Math.PI) / 180;
  const azimRad = (azimDeg * Math.PI) / 180;
  const cosElev = Math.cos(elevRad);

  out.phase = wrapped;
  out.elevationDeg = elevDeg;
  out.azimuthDeg = azimDeg;
  out.sunDirX = cosElev * Math.sin(azimRad);
  out.sunDirY = Math.sin(elevRad);
  out.sunDirZ = cosElev * Math.cos(azimRad);

  out.sunColor = lerpHexColor(kfA.sunColor, kfB.sunColor, t);
  out.sunIntensity = lerpScalar(kfA.sunIntensity, kfB.sunIntensity, t);
  out.hemiSkyColor = lerpHexColor(kfA.hemiSkyColor, kfB.hemiSkyColor, t);
  out.hemiGroundColor = lerpHexColor(kfA.hemiGroundColor, kfB.hemiGroundColor, t);
  out.hemiIntensity = lerpScalar(kfA.hemiIntensity, kfB.hemiIntensity, t);
  out.fogColor = lerpHexColor(kfA.fogColor, kfB.fogColor, t);
  out.fogDensity = lerpScalar(kfA.fogDensity, kfB.fogDensity, t);
  out.exposure = lerpScalar(kfA.exposure, kfB.exposure, t);
  out.envIntensity = lerpScalar(kfA.envIntensity, kfB.envIntensity, t);
  out.bloomStrength = lerpScalar(kfA.bloomStrength, kfB.bloomStrength, t);
  out.bloomThreshold = lerpScalar(kfA.bloomThreshold, kfB.bloomThreshold, t);
  out.bloomRadius = lerpScalar(kfA.bloomRadius, kfB.bloomRadius, t);
  out.gradeContrast = lerpScalar(kfA.gradeContrast, kfB.gradeContrast, t);
  out.gradeSaturation = lerpScalar(kfA.gradeSaturation, kfB.gradeSaturation, t);
  out.gradeVibrance = lerpScalar(kfA.gradeVibrance, kfB.gradeVibrance, t);
  out.gradeVignette = lerpScalar(kfA.gradeVignette, kfB.gradeVignette, t);
  out.shadowTintR = lerpScalar(kfA.shadowTint[0], kfB.shadowTint[0], t);
  out.shadowTintG = lerpScalar(kfA.shadowTint[1], kfB.shadowTint[1], t);
  out.shadowTintB = lerpScalar(kfA.shadowTint[2], kfB.shadowTint[2], t);
  out.highlightTintR = lerpScalar(kfA.highlightTint[0], kfB.highlightTint[0], t);
  out.highlightTintG = lerpScalar(kfA.highlightTint[1], kfB.highlightTint[1], t);
  out.highlightTintB = lerpScalar(kfA.highlightTint[2], kfB.highlightTint[2], t);
  out.turbidity = lerpScalar(kfA.turbidity, kfB.turbidity, t);
  out.rayleigh = lerpScalar(kfA.rayleigh, kfB.rayleigh, t);
  out.mieCoefficient = lerpScalar(kfA.mieCoefficient, kfB.mieCoefficient, t);
  out.mieDirectionalG = lerpScalar(kfA.mieDirectionalG, kfB.mieDirectionalG, t);
  out.azureBlend = lerpScalar(kfA.azureBlend, kfB.azureBlend, t);
  out.twilightFactor = lerpScalar(kfA.twilightFactor, kfB.twilightFactor, t);
  out.nightGlow = lerpScalar(kfA.nightGlow, kfB.nightGlow, t);
  return out;
}

export function getPresetCyclePhase(presetId: LightingPresetId): number {
  return presetId === 'sunset' ? 0.28 : presetId === 'morning' ? 0.75 : 0.0;
}

export function getNextLightingPresetId(current: LightingPresetId): LightingPresetId {
  const idx = LIGHTING_PRESET_ORDER.indexOf(current);
  return LIGHTING_PRESET_ORDER[(idx + 1) % LIGHTING_PRESET_ORDER.length];
}
