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
    sunColor: 0xfff5e0,
    sunIntensity: 2.38,
    hemiSkyColor: 0x8cc8ff,
    hemiGroundColor: 0xc2a178,
    hemiIntensity: 0.86,
    fogColor: 0xb6d0e6,
    fogDensity: 0.0005,
    exposure: 1.04,
    bloom: {
      strength: 0.34,
      radius: 0.32,
      threshold: 1.25,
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
    sunColor: 0xffd292,
    sunIntensity: 2.38,
    hemiSkyColor: 0xaad0f5,
    hemiGroundColor: 0xb8946e,
    hemiIntensity: 0.75,
    fogColor: 0xdccbb8,
    fogDensity: 0.0006,
    exposure: 1.0,
    bloom: {
      strength: 0.42,
      radius: 0.36,
      threshold: 1.2,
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
    sunColor: 0xff8d4a,
    sunIntensity: 2.55,
    hemiSkyColor: 0x7384c8,
    hemiGroundColor: 0x7d573e,
    hemiIntensity: 0.62,
    fogColor: 0xc48b6e,
    fogDensity: 0.00066,
    exposure: 0.96,
    bloom: {
      strength: 0.54,
      radius: 0.4,
      threshold: 1.15,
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

export function getNextLightingPresetId(current: LightingPresetId): LightingPresetId {
  const idx = LIGHTING_PRESET_ORDER.indexOf(current);
  return LIGHTING_PRESET_ORDER[(idx + 1) % LIGHTING_PRESET_ORDER.length];
}
