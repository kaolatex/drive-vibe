import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import {
  DEFAULT_LIGHTING_PRESET_ID,
  getNextLightingPresetId,
  LIGHTING_PRESETS,
  type LightingPreset,
  type LightingPresetId,
} from './LightingPresets';

export type { LightingPreset, LightingPresetId } from './LightingPresets';
export { LIGHTING_PRESETS } from './LightingPresets';

export type GraphicsQuality = 'low' | 'med' | 'high';
export type MapAtmosphereMode = 'default' | 'alpine';

const ALPINE_HDRI_PATH = '/hdri/alpine_day.hdr';
const ALPINE_DAY_FOG_COLOR = 0x9ed5ff;
const ALPINE_DAY_FOG_DENSITY = 0.00016;
const ALPINE_SUN_OFFSET: readonly [number, number, number] = [106, 82, 74];
const ALPINE_SUN_COLOR = 0xfff7ea;
const ALPINE_SUN_INTENSITY = 3.25;
const ALPINE_HEMI_SKY = 0x55aeff;
const ALPINE_HEMI_GROUND = 0x3c542b;
const ALPINE_HEMI_INTENSITY = 0.60;

interface GraphicsQualityProfile {
  readonly maxPixelRatio: number;
  readonly renderScale: number;
  readonly shadowsEnabled: boolean;
  readonly shadowMapSize: number;
  readonly bloomEnabled: boolean;
  readonly msaaSamples: number;
}

const GRAPHICS_PROFILES: Record<GraphicsQuality, GraphicsQualityProfile> = {
  low: {
    maxPixelRatio: 1.0,
    renderScale: 0.78,
    shadowsEnabled: false,
    shadowMapSize: 512,
    bloomEnabled: false,
    msaaSamples: 0,
  },
  med: {
    maxPixelRatio: 1.35,
    renderScale: 1.0,
    shadowsEnabled: true,
    shadowMapSize: 1024,
    bloomEnabled: true,
    msaaSamples: 0,
  },
  high: {
    // Cap pixel ratio at 1.5 on mobile/iPad Retina & 1.75 on desktop to protect fill-rate
    maxPixelRatio: 1.75,
    renderScale: 1.0,
    shadowsEnabled: true,
    shadowMapSize: 2048,
    bloomEnabled: true,
    msaaSamples: 2,
  },
};

function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return coarsePointer || navigator.maxTouchPoints > 1;
}

function resolveEffectivePixelRatio(profile: GraphicsQualityProfile): number {
  const deviceCap = isTouchDevice() ? Math.min(profile.maxPixelRatio, 1.5) : profile.maxPixelRatio;
  return Math.min(window.devicePixelRatio || 1, deviceCap) * profile.renderScale;
}

function detectDefaultGraphicsQuality(): GraphicsQuality {
  if (typeof window === 'undefined') return 'high';
  return isTouchDevice() ? 'med' : 'high';
}

const GROUND_SIZE = 2000;
const GRID_TILE_METERS = 10;
const SHADOW_RANGE = 116;
const AUTO_TIME_CYCLE_DURATION_SEC = 135;
const PMREM_REBAKE_INTERVAL_SEC = 5.5;

interface DynamicTimeKeyframe {
  readonly phase: number;
  readonly sunOffset: readonly [number, number, number];
  readonly sunColor: number;
  readonly sunIntensity: number;
  readonly hemiSkyColor: number;
  readonly hemiGroundColor: number;
  readonly hemiIntensity: number;
  readonly fogColor: number;
  readonly fogDensity: number;
  readonly exposure: number;
  readonly bloomStrength: number;
  readonly turbidity: number;
  readonly rayleigh: number;
  readonly mieCoefficient: number;
  readonly mieDirectionalG: number;
  readonly azureBlend: number;
  readonly twilightFactor: number;
  readonly nightGlow: number;
}

const ALPINE_TIME_KEYFRAMES: readonly DynamicTimeKeyframe[] = [
  // 0.00 — Crisp Swiss Azure Midday
  {
    phase: 0.0,
    sunOffset: ALPINE_SUN_OFFSET,
    sunColor: ALPINE_SUN_COLOR,
    sunIntensity: ALPINE_SUN_INTENSITY,
    hemiSkyColor: ALPINE_HEMI_SKY,
    hemiGroundColor: ALPINE_HEMI_GROUND,
    hemiIntensity: ALPINE_HEMI_INTENSITY,
    fogColor: ALPINE_DAY_FOG_COLOR,
    fogDensity: ALPINE_DAY_FOG_DENSITY,
    exposure: 0.94,
    bloomStrength: 0.14,
    turbidity: 1.8,
    rayleigh: 2.2,
    mieCoefficient: 0.004,
    mieDirectionalG: 0.72,
    azureBlend: 0.76,
    twilightFactor: 0.0,
    nightGlow: 0.0,
  },
  // 0.34 — Golden-Orange Alpenglow Sunset
  {
    phase: 0.34,
    sunOffset: [-108, 26, 48],
    sunColor: 0xff8c48,
    sunIntensity: 2.65,
    hemiSkyColor: 0x7384c8,
    hemiGroundColor: 0x5c412d,
    hemiIntensity: 0.48,
    fogColor: 0xc98c6e,
    fogDensity: 0.00024,
    exposure: 0.92,
    bloomStrength: 0.34,
    turbidity: 8.6,
    rayleigh: 2.9,
    mieCoefficient: 0.008,
    mieDirectionalG: 0.86,
    azureBlend: 0.1,
    twilightFactor: 0.16,
    nightGlow: 0.78,
  },
  // 0.56 — Deep Alpine Blue-Hour Twilight (Headlights & Tunnel Glow Pop!)
  {
    phase: 0.56,
    sunOffset: [-48, 22, -96],
    sunColor: 0x7da4e8,
    sunIntensity: 0.92,
    hemiSkyColor: 0x35508c,
    hemiGroundColor: 0x1d281c,
    hemiIntensity: 0.38,
    fogColor: 0x2c426e,
    fogDensity: 0.00026,
    exposure: 0.88,
    bloomStrength: 0.42,
    turbidity: 4.5,
    rayleigh: 2.6,
    mieCoefficient: 0.004,
    mieDirectionalG: 0.78,
    azureBlend: 0.05,
    twilightFactor: 0.68,
    nightGlow: 1.0,
  },
  // 0.78 — Crisp Pink-Gold Alpine Morning Sunrise
  {
    phase: 0.78,
    sunOffset: [108, 30, -24],
    sunColor: 0xffd294,
    sunIntensity: 2.55,
    hemiSkyColor: 0x9ecaf5,
    hemiGroundColor: 0x5a5038,
    hemiIntensity: 0.55,
    fogColor: 0xd8c8b6,
    fogDensity: 0.00022,
    exposure: 0.95,
    bloomStrength: 0.24,
    turbidity: 5.0,
    rayleigh: 2.0,
    mieCoefficient: 0.006,
    mieDirectionalG: 0.82,
    azureBlend: 0.32,
    twilightFactor: 0.02,
    nightGlow: 0.24,
  },
];

interface CachedSky {
  background: THREE.Texture;
  envTarget: THREE.WebGLRenderTarget;
}

/**
 * Post-tonemap Cinematic Color Grading + Lens Vignette + Anti-Banding Dither pass.
 * All tint, contrast, saturation, and vignette values are driven live by the active LightingPreset.
 */
const CinematicGradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uVignetteStrength: { value: 0.16 },
    uContrast: { value: 1.04 },
    uSaturation: { value: 1.04 },
    uShadowTint: { value: new THREE.Vector3(0, 0, 0.006) },
    uHighlightTint: { value: new THREE.Vector3(0.004, 0.004, 0) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignetteStrength;
    uniform float uContrast;
    uniform float uSaturation;
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;
    varying vec2 vUv;

    float ditherHash(vec2 p) {
      return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    }

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 col = texel.rgb;

      col = (col - 0.5) * uContrast + 0.5;

      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float shadowMask = clamp(1.0 - smoothstep(0.05, 0.52, luma), 0.0, 1.0);
      float highlightMask = clamp(smoothstep(0.38, 0.92, luma), 0.0, 1.0);

      col += shadowMask * uShadowTint;
      col += highlightMask * uHighlightTint;

      float postLuma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(postLuma), col, uSaturation);

      vec2 centered = (vUv - 0.5) * vec2(1.15, 1.0);
      float distSq = dot(centered, centered);
      float vignette = 1.0 - smoothstep(0.18, 0.85, distSq) * uVignetteStrength;
      col *= vignette;

      col += ditherHash(gl_FragCoord.xy) * (1.0 / 255.0);

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), texel.a);
    }
  `,
};

/**
 * Data-driven Three.js Rendering Pipeline supporting live Lighting Presets
 * (`DAY` / `MORNING` / `SUNSET`) with dynamic PMREM sky reflections, ACESFilmicToneMapping,
 * 2048x2048 vehicle-tracking PCFSoftShadowMap, selective UnrealBloomPass, and CinematicGradeShader.
 */
export class Scene {
  public readonly scene: THREE.Scene;
  public readonly renderer: THREE.WebGLRenderer;

  private activePreset: LightingPreset;
  private graphicsQuality: GraphicsQuality = detectDefaultGraphicsQuality();
  private readonly activeSunOffset = new THREE.Vector3();
  private readonly fog: THREE.FogExp2;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly sunTarget: THREE.Object3D;
  private readonly groundMesh: THREE.Mesh;
  private readonly gridTexture: THREE.CanvasTexture;

  private readonly pmremGenerator: THREE.PMREMGenerator;
  private readonly textureLoader = new THREE.TextureLoader();
  private readonly rgbeLoader = new HDRLoader();
  private atmosphereMode: MapAtmosphereMode = 'default';
  private alpineHdriCache: CachedSky | null = null;
  private alpineHdriInFlight = false;
  private alpineHdriFailed = false;
  private readonly fallbackSky: Sky;
  private readonly skyBakeScene: THREE.Scene;
  private readonly skyBakeMesh: Sky;
  private fallbackEnvTarget: THREE.WebGLRenderTarget | null = null;
  private readonly skyCache = new Map<LightingPresetId, CachedSky>();
  private readonly skyInFlight = new Set<LightingPresetId>();
  private readonly skyFailed = new Set<LightingPresetId>();

  // Post-processing pipeline (initialized lazily on first render with active camera)
  private composer: EffectComposer | null = null;
  private composerTarget: THREE.WebGLRenderTarget | null = null;
  private renderPass: RenderPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private outputPass: OutputPass | null = null;
  private gradePass: ShaderPass | null = null;

  private viewportWidth: number;
  private viewportHeight: number;
  private disposed = false;

  // Continuous Dynamic Time-of-Day Cycle state
  private autoTimeCycle = false;
  private timeCyclePhase = 0.0;
  private envRebakeTimer = 0.0;
  private currentNightGlow = 0.0;
  private lastShadowSnapX = Number.NaN;
  private lastShadowSnapY = Number.NaN;
  private lastShadowSnapZ = Number.NaN;
  private readonly cycleSunDir = new THREE.Vector3();
  private readonly cycleResult = {
    active: false,
    sunDir: new THREE.Vector3(),
    sunColorHex: 0xffffff,
    nightGlowFactor: 0,
  };
  private readonly tmpColorA = new THREE.Color();
  private readonly tmpColorB = new THREE.Color();
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();

  constructor(container: HTMLElement, initialPresetId: LightingPresetId = DEFAULT_LIGHTING_PRESET_ID) {
    this.activePreset = LIGHTING_PRESETS[initialPresetId];
    this.activeSunOffset.set(...this.activePreset.sunOffset);

    this.scene = new THREE.Scene();

    this.fog = new THREE.FogExp2(
      this.activePreset.fogColor,
      this.activePreset.fogDensity,
    );
    this.scene.fog = this.fog;

    this.viewportWidth = container.clientWidth || window.innerWidth;
    this.viewportHeight = container.clientHeight || window.innerHeight;

    const profile = GRAPHICS_PROFILES[this.graphicsQuality];
    this.renderer = new THREE.WebGLRenderer({
      antialias: profile.msaaSamples > 0,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(resolveEffectivePixelRatio(profile));
    this.renderer.setSize(this.viewportWidth, this.viewportHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.activePreset.exposure;
    this.renderer.shadowMap.enabled = profile.shadowsEnabled;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    container.appendChild(this.renderer.domElement);

    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.pmremGenerator.compileEquirectangularShader();

    // Physical Three.js `Sky` addon fallback (clamped <= 1.15 nits so sky NEVER triggers white UnrealBloom!)
    this.fallbackSky = new Sky();
    this.fallbackSky.scale.setScalar(10000);
    this.fallbackSky.name = 'ProceduralSkyFallback';
    this.fallbackSky.material.uniforms.uSwissAzureBlend = { value: 0.76 };
    this.fallbackSky.material.uniforms.uTwilightFactor = { value: 0.0 };
    this.fallbackSky.material.fragmentShader = this.fallbackSky.material.fragmentShader
      .replace(
        'void main() {',
        /* glsl */ `
        uniform float uSwissAzureBlend;
        uniform float uTwilightFactor;
        void main() {
        `,
      )
      .replace(
        'gl_FragColor = vec4( texColor, 1.0 );',
        /* glsl */ `
        // Preserve rich Swiss postcard azure blue at midday while transitioning smoothly into sunset & twilight!
        float skyElev = clamp( direction.y, 0.0, 1.0 );
        vec3 swissAzure = mix( vec3( 0.065, 0.34, 0.78 ), vec3( 0.004, 0.145, 0.58 ), pow( skyElev, 0.52 ) );
        vec3 skyClamped = min( texColor, vec3( 1.08 ) );
        vec3 dayBlended = mix( skyClamped, swissAzure, uSwissAzureBlend );
        vec3 twilightSky = mix( vec3( 0.11, 0.09, 0.19 ), vec3( 0.012, 0.024, 0.085 ), pow( skyElev, 0.55 ) );
        vec3 finalSky = mix( dayBlended, twilightSky, uTwilightFactor );
        gl_FragColor = vec4( min( finalSky, vec3( 1.15 ) ), 1.0 );
        `,
      );
    this.fallbackSky.material.needsUpdate = true;
    this.scene.add(this.fallbackSky);

    this.skyBakeScene = new THREE.Scene();
    this.skyBakeMesh = new Sky();
    this.skyBakeMesh.scale.setScalar(1000);
    this.skyBakeMesh.material.uniforms.uSwissAzureBlend = { value: 0.76 };
    this.skyBakeMesh.material.uniforms.uTwilightFactor = { value: 0.0 };
    this.skyBakeMesh.material.fragmentShader = this.fallbackSky.material.fragmentShader;
    this.skyBakeMesh.material.needsUpdate = true;
    this.skyBakeScene.add(this.skyBakeMesh);

    this.hemiLight = new THREE.HemisphereLight(
      this.activePreset.hemiSkyColor,
      this.activePreset.hemiGroundColor,
      this.activePreset.hemiIntensity,
    );
    this.hemiLight.position.set(0, 50, 0);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(
      this.activePreset.sunColor,
      this.activePreset.sunIntensity,
    );
    this.sunLight.position.copy(this.activeSunOffset);
    this.sunLight.castShadow = profile.shadowsEnabled;
    this.sunLight.shadow.mapSize.set(profile.shadowMapSize, profile.shadowMapSize);
    this.sunLight.shadow.camera.near = 4;
    this.sunLight.shadow.camera.far = 480;
    this.sunLight.shadow.camera.left = -SHADOW_RANGE;
    this.sunLight.shadow.camera.right = SHADOW_RANGE;
    this.sunLight.shadow.camera.top = SHADOW_RANGE;
    this.sunLight.shadow.camera.bottom = -SHADOW_RANGE;
    this.sunLight.shadow.bias = -0.00032;
    this.sunLight.shadow.normalBias = 0.032;
    this.sunLight.shadow.radius = 2.0;

    this.sunTarget = new THREE.Object3D();
    this.scene.add(this.sunTarget);
    this.sunLight.target = this.sunTarget;
    this.scene.add(this.sunLight);

    // Mount instant Three.js Sky fallback, then stream real 2K Pure-Sky HDRI for the active preset
    this.applySkyAndEnvironment(this.activePreset);

    // Flat 2000x2000 fallback proving-ground grid (hidden automatically when OSM map loads)
    this.gridTexture = this.createGridTexture();
    const groundGeo = new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE);
    const groundMat = new THREE.MeshStandardMaterial({
      map: this.gridTexture,
      roughness: 0.88,
      metalness: 0.05,
    });

    this.groundMesh = new THREE.Mesh(groundGeo, groundMat);
    this.groundMesh.rotation.x = -Math.PI / 2;
    this.groundMesh.receiveShadow = true;
    this.groundMesh.name = 'TestGround';
    this.scene.add(this.groundMesh);
  }

  public getLightingPreset(): LightingPreset {
    return this.activePreset;
  }

  public getGraphicsQuality(): GraphicsQuality {
    return this.graphicsQuality;
  }

  /**
   * Adjusts pixel ratio / render scale, shadow map resolution, and bloom pass live
   * to keep frame rate locked across desktop and mobile GPUs.
   */
  public setGraphicsQuality(quality: GraphicsQuality): void {
    if (this.graphicsQuality === quality) return;
    this.graphicsQuality = quality;
    const profile = GRAPHICS_PROFILES[quality];

    const pixelRatio = resolveEffectivePixelRatio(profile);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(this.viewportWidth, this.viewportHeight);

    this.renderer.shadowMap.enabled = profile.shadowsEnabled;
    this.sunLight.castShadow = profile.shadowsEnabled;
    if (profile.shadowsEnabled && this.sunLight.shadow.mapSize.x !== profile.shadowMapSize) {
      this.sunLight.shadow.mapSize.set(profile.shadowMapSize, profile.shadowMapSize);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
    }
    this.renderer.shadowMap.needsUpdate = true;

    if (this.composer) {
      this.composer.setPixelRatio(pixelRatio);
      this.composer.setSize(this.viewportWidth, this.viewportHeight);
    }
    if (this.bloomPass) {
      this.bloomPass.enabled = profile.bloomEnabled;
      // Half-res bloom keeps identical soft glow while slashing fill-rate by ~75%
      this.bloomPass.setSize(
        Math.max(1, Math.floor(this.viewportWidth * 0.5)),
        Math.max(1, Math.floor(this.viewportHeight * 0.5)),
      );
    }
  }

  /**
   * Switches lighting, fog, exposure, bloom, color grading, and PMREM sky reflections
   * live in real time with zero map reload and zero texture leaks.
   */
  public setLightingPreset(presetId: LightingPresetId): LightingPreset {
    const preset = LIGHTING_PRESETS[presetId];
    this.activePreset = preset;
    this.timeCyclePhase = presetId === 'sunset' ? 0.34 : presetId === 'morning' ? 0.78 : 0.0;
    this.currentNightGlow = presetId === 'sunset' ? 0.78 : presetId === 'morning' ? 0.24 : 0.0;

    const isAlpineDay = this.atmosphereMode === 'alpine' && preset.id === 'day';

    this.activeSunOffset.set(...(isAlpineDay ? ALPINE_SUN_OFFSET : preset.sunOffset));
    this.sunLight.color.setHex(isAlpineDay ? ALPINE_SUN_COLOR : preset.sunColor);
    this.sunLight.intensity = isAlpineDay ? ALPINE_SUN_INTENSITY : preset.sunIntensity;
    this.sunLight.position.set(
      this.sunTarget.position.x + this.activeSunOffset.x,
      this.sunTarget.position.y + this.activeSunOffset.y,
      this.sunTarget.position.z + this.activeSunOffset.z,
    );

    this.hemiLight.color.setHex(isAlpineDay ? ALPINE_HEMI_SKY : preset.hemiSkyColor);
    this.hemiLight.groundColor.setHex(isAlpineDay ? ALPINE_HEMI_GROUND : preset.hemiGroundColor);
    this.hemiLight.intensity = isAlpineDay ? ALPINE_HEMI_INTENSITY : preset.hemiIntensity;

    this.fog.color.setHex(isAlpineDay ? ALPINE_DAY_FOG_COLOR : preset.fogColor);
    this.fog.density = isAlpineDay ? ALPINE_DAY_FOG_DENSITY : preset.fogDensity;

    this.renderer.toneMappingExposure = isAlpineDay ? 0.94 : preset.exposure;

    if (this.bloomPass) {
      this.bloomPass.strength = isAlpineDay ? 0.14 : preset.bloom.strength;
      this.bloomPass.radius = isAlpineDay ? 0.26 : preset.bloom.radius;
      this.bloomPass.threshold = isAlpineDay ? 1.85 : preset.bloom.threshold;
    }

    if (this.gradePass) {
      this.syncGradePassUniforms(preset);
    }

    // Switch real 2K HDRI (instant from cache, or Three.js Sky fallback while loading)
    this.applySkyAndEnvironment(preset);

    return preset;
  }

  /** Cycles cleanly through DAY -> MORNING -> SUNSET -> DAY. */
  public cycleLightingPreset(): LightingPreset {
    return this.setLightingPreset(getNextLightingPresetId(this.activePreset.id));
  }

  public isAutoTimeCycle(): boolean {
    return this.autoTimeCycle;
  }

  /** Enables or disables smooth continuous Dynamic Time-of-Day atmosphere cycling. */
  public setAutoTimeCycle(enabled: boolean): void {
    if (this.autoTimeCycle === enabled) return;
    this.autoTimeCycle = enabled;
    this.envRebakeTimer = 0;
    if (!enabled) {
      this.setLightingPreset(this.activePreset.id);
    }
  }

  public getNightGlowFactor(): number {
    return this.currentNightGlow;
  }

  /**
   * Smoothly advances the Dynamic Time-of-Day Cycle across Day -> Sunset -> Twilight -> Morning
   * at 60 FPS with zero per-frame allocations and throttled PMREM sky reflection updates.
   */
  public updateTimeCycle(dt: number): {
    active: boolean;
    sunDir: THREE.Vector3;
    sunColorHex: number;
    nightGlowFactor: number;
  } {
    this.cycleSunDir.copy(this.activeSunOffset).normalize();
    if (!this.autoTimeCycle) {
      this.cycleResult.active = false;
      this.cycleResult.sunDir.copy(this.cycleSunDir);
      this.cycleResult.sunColorHex = this.sunLight.color.getHex();
      this.cycleResult.nightGlowFactor = this.currentNightGlow;
      return this.cycleResult;
    }

    this.timeCyclePhase = (this.timeCyclePhase + dt / AUTO_TIME_CYCLE_DURATION_SEC) % 1.0;
    const p = this.timeCyclePhase;

    const frames = ALPINE_TIME_KEYFRAMES;
    let idxA = frames.length - 1;
    let idxB = 0;
    for (let i = 0; i < frames.length; i++) {
      const next = (i + 1) % frames.length;
      const pA = frames[i].phase;
      const pB = next === 0 ? 1.0 : frames[next].phase;
      if (p >= pA && p < pB) {
        idxA = i;
        idxB = next;
        break;
      }
    }

    const kfA = frames[idxA];
    const kfB = frames[idxB];
    const startP = kfA.phase;
    const endP = idxB === 0 ? 1.0 : kfB.phase;
    const rawT = THREE.MathUtils.clamp((p - startP) / Math.max(1e-4, endP - startP), 0, 1);
    // Quintic smootherstep for silky lighting & color transitions
    const t = rawT * rawT * rawT * (rawT * (rawT * 6 - 15) + 10);

    // Spherical-style normalized sun arc interpolation so sun never dips underground
    this.tmpVecA.set(...kfA.sunOffset);
    this.tmpVecB.set(...kfB.sunOffset);
    const lenA = this.tmpVecA.length();
    const lenB = this.tmpVecB.length();
    this.tmpVecA.normalize();
    this.tmpVecB.normalize();
    this.activeSunOffset
      .copy(this.tmpVecA)
      .lerp(this.tmpVecB, t)
      .normalize()
      .multiplyScalar(THREE.MathUtils.lerp(lenA, lenB, t));
    this.activeSunOffset.y = Math.max(14, this.activeSunOffset.y);

    this.sunLight.position.set(
      this.sunTarget.position.x + this.activeSunOffset.x,
      this.sunTarget.position.y + this.activeSunOffset.y,
      this.sunTarget.position.z + this.activeSunOffset.z,
    );

    this.tmpColorA.setHex(kfA.sunColor);
    this.tmpColorB.setHex(kfB.sunColor);
    this.sunLight.color.copy(this.tmpColorA).lerp(this.tmpColorB, t);
    this.sunLight.intensity = THREE.MathUtils.lerp(kfA.sunIntensity, kfB.sunIntensity, t);

    this.tmpColorA.setHex(kfA.hemiSkyColor);
    this.tmpColorB.setHex(kfB.hemiSkyColor);
    this.hemiLight.color.copy(this.tmpColorA).lerp(this.tmpColorB, t);

    this.tmpColorA.setHex(kfA.hemiGroundColor);
    this.tmpColorB.setHex(kfB.hemiGroundColor);
    this.hemiLight.groundColor.copy(this.tmpColorA).lerp(this.tmpColorB, t);
    this.hemiLight.intensity = THREE.MathUtils.lerp(kfA.hemiIntensity, kfB.hemiIntensity, t);

    this.tmpColorA.setHex(kfA.fogColor);
    this.tmpColorB.setHex(kfB.fogColor);
    this.fog.color.copy(this.tmpColorA).lerp(this.tmpColorB, t);
    this.fog.density = THREE.MathUtils.lerp(kfA.fogDensity, kfB.fogDensity, t);

    this.renderer.toneMappingExposure = THREE.MathUtils.lerp(kfA.exposure, kfB.exposure, t);
    if (this.bloomPass) {
      const nextStrength = THREE.MathUtils.lerp(kfA.bloomStrength, kfB.bloomStrength, t);
      if (Math.abs(this.bloomPass.strength - nextStrength) > 0.004) {
        this.bloomPass.strength = nextStrength;
      }
    }

    const turb = THREE.MathUtils.lerp(kfA.turbidity, kfB.turbidity, t);
    const ray = THREE.MathUtils.lerp(kfA.rayleigh, kfB.rayleigh, t);
    const mieC = THREE.MathUtils.lerp(kfA.mieCoefficient, kfB.mieCoefficient, t);
    const mieG = THREE.MathUtils.lerp(kfA.mieDirectionalG, kfB.mieDirectionalG, t);
    const azureBlend = THREE.MathUtils.lerp(kfA.azureBlend, kfB.azureBlend, t);
    const twilightFactor = THREE.MathUtils.lerp(kfA.twilightFactor, kfB.twilightFactor, t);
    this.currentNightGlow = THREE.MathUtils.lerp(kfA.nightGlow, kfB.nightGlow, t);

    this.cycleSunDir.copy(this.activeSunOffset).normalize();
    const sunScaled = this.tmpVecA.copy(this.cycleSunDir).multiplyScalar(450000);

    // Update visible sky directly (Zero array allocation; skyBakeMesh synced only on PMREM rebake)
    const skyU = this.fallbackSky.material.uniforms;
    skyU.turbidity.value = turb;
    skyU.rayleigh.value = ray;
    skyU.mieCoefficient.value = mieC;
    skyU.mieDirectionalG.value = mieG;
    if (skyU.showSunDisc) skyU.showSunDisc.value = 0.00025;
    if (skyU.uSwissAzureBlend) skyU.uSwissAzureBlend.value = azureBlend;
    if (skyU.uTwilightFactor) skyU.uTwilightFactor.value = twilightFactor;
    (skyU.sunPosition.value as THREE.Vector3).copy(sunScaled);

    this.fallbackSky.visible = true;
    this.scene.background = null;

    // Throttle expensive PMREM cubemap rebake to every 5.5s (and skip on low quality to stop frame hitches)
    if (this.graphicsQuality !== 'low') {
      this.envRebakeTimer += dt;
      if (this.envRebakeTimer >= PMREM_REBAKE_INTERVAL_SEC) {
        this.envRebakeTimer = 0;
        const bakeU = this.skyBakeMesh.material.uniforms;
        bakeU.turbidity.value = turb;
        bakeU.rayleigh.value = ray;
        bakeU.mieCoefficient.value = mieC;
        bakeU.mieDirectionalG.value = mieG;
        if (bakeU.showSunDisc) bakeU.showSunDisc.value = 0.00025;
        if (bakeU.uSwissAzureBlend) bakeU.uSwissAzureBlend.value = azureBlend;
        if (bakeU.uTwilightFactor) bakeU.uTwilightFactor.value = twilightFactor;
        (bakeU.sunPosition.value as THREE.Vector3).copy(sunScaled);

        const nextEnvTarget = this.pmremGenerator.fromScene(this.skyBakeScene);
        if (this.fallbackEnvTarget) {
          this.fallbackEnvTarget.dispose();
        }
        this.fallbackEnvTarget = nextEnvTarget;
        this.scene.environment = nextEnvTarget.texture;
        this.scene.environmentIntensity = THREE.MathUtils.lerp(0.92, 0.48, twilightFactor);
      }
    }

    this.cycleResult.active = true;
    this.cycleResult.sunDir.copy(this.cycleSunDir);
    this.cycleResult.sunColorHex = this.sunLight.color.getHex();
    this.cycleResult.nightGlowFactor = this.currentNightGlow;
    return this.cycleResult;
  }

  public add(object: THREE.Object3D): void {
    this.scene.add(object);
  }

  public remove(object: THREE.Object3D): void {
    this.scene.remove(object);
  }

  /** Toggles the flat fallback proving-ground grid when a real 3D world map is loaded. */
  public setTestGroundVisible(visible: boolean): void {
    this.groundMesh.visible = visible;
  }

  /** Switches sky/fog atmosphere profile cleanly between coastal Bangsaen and Swiss Alpine Pass. */
  public setMapAtmosphere(mode: MapAtmosphereMode): void {
    if (this.atmosphereMode === mode) return;
    this.atmosphereMode = mode;
    this.setLightingPreset(this.activePreset.id);
  }

  /** Keeps the directional shadow frustum tightly centered around the active target (dirty-checked). */
  public updateShadowFocus(worldPosition: THREE.Vector3): void {
    const snapX = Math.round(worldPosition.x * 2) * 0.5;
    const snapY = Math.round(worldPosition.y * 2) * 0.5;
    const snapZ = Math.round(worldPosition.z * 2) * 0.5;

    if (
      snapX === this.lastShadowSnapX &&
      snapY === this.lastShadowSnapY &&
      snapZ === this.lastShadowSnapZ &&
      !this.autoTimeCycle
    ) {
      return;
    }

    this.lastShadowSnapX = snapX;
    this.lastShadowSnapY = snapY;
    this.lastShadowSnapZ = snapZ;

    this.sunTarget.position.set(snapX, snapY, snapZ);
    this.sunLight.position.set(
      snapX + this.activeSunOffset.x,
      snapY + this.activeSunOffset.y,
      snapZ + this.activeSunOffset.z,
    );
    this.fallbackSky.position.set(snapX, 0, snapZ);
  }

  public resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    this.viewportWidth = width;
    this.viewportHeight = height;
    this.renderer.setSize(width, height);

    if (this.composer) {
      this.composer.setSize(width, height);
    }
    if (this.bloomPass) {
      this.bloomPass.setSize(
        Math.max(1, Math.floor(width * 0.5)),
        Math.max(1, Math.floor(height * 0.5)),
      );
    }
  }

  public render(camera: THREE.Camera): void {
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();

    if (!this.composer) {
      this.initPostProcessing(camera);
    }

    if (this.composer && this.renderPass) {
      this.renderPass.camera = camera;
      this.composer.render();
      return;
    }

    this.renderer.render(this.scene, camera);
  }

  public dispose(): void {
    this.disposed = true;

    this.disposeEnvironmentTextures();
    this.fallbackSky.geometry.dispose();
    if (this.fallbackSky.material instanceof THREE.Material) {
      this.fallbackSky.material.dispose();
    }
    this.skyBakeMesh.geometry.dispose();
    if (this.skyBakeMesh.material instanceof THREE.Material) {
      this.skyBakeMesh.material.dispose();
    }
    this.pmremGenerator.dispose();

    if (this.bloomPass) {
      this.bloomPass.dispose();
      this.bloomPass = null;
    }
    if (this.outputPass) {
      this.outputPass.dispose();
      this.outputPass = null;
    }
    if (this.gradePass) {
      this.gradePass.dispose();
      this.gradePass = null;
    }
    if (this.composer) {
      this.composer.dispose();
      this.composer = null;
    }
    if (this.composerTarget) {
      this.composerTarget.dispose();
      this.composerTarget = null;
    }
    this.renderPass = null;

    this.groundMesh.geometry.dispose();
    if (this.groundMesh.material instanceof THREE.Material) {
      this.groundMesh.material.dispose();
    }
    this.gridTexture.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private initPostProcessing(camera: THREE.Camera): void {
    const pixelRatio = this.renderer.getPixelRatio();
    const width = Math.max(1, Math.floor(this.viewportWidth * pixelRatio));
    const height = Math.max(1, Math.floor(this.viewportHeight * pixelRatio));

    const activeProfile = GRAPHICS_PROFILES[this.graphicsQuality];
    this.composerTarget = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      samples: activeProfile.msaaSamples,
    });

    this.composer = new EffectComposer(this.renderer, this.composerTarget);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(this.viewportWidth, this.viewportHeight);

    this.renderPass = new RenderPass(this.scene, camera);

    const { bloom } = this.activePreset;
    // Half-resolution bloom mip chain dramatically improves GPU fill-rate on iPad/mobile & PC
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(
        Math.max(1, Math.floor(this.viewportWidth * 0.5)),
        Math.max(1, Math.floor(this.viewportHeight * 0.5)),
      ),
      this.atmosphereMode === 'alpine' && this.activePreset.id === 'day' ? 0.14 : bloom.strength,
      this.atmosphereMode === 'alpine' && this.activePreset.id === 'day' ? 0.24 : bloom.radius,
      this.atmosphereMode === 'alpine' && this.activePreset.id === 'day' ? 1.65 : bloom.threshold,
    );
    this.bloomPass.enabled = GRAPHICS_PROFILES[this.graphicsQuality].bloomEnabled;

    this.outputPass = new OutputPass();
    this.gradePass = new ShaderPass(CinematicGradeShader);
    this.syncGradePassUniforms(this.activePreset);

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.outputPass);
    this.composer.addPass(this.gradePass);
  }

  private syncGradePassUniforms(preset: LightingPreset): void {
    if (!this.gradePass) return;
    const isAlpineDay = this.atmosphereMode === 'alpine' && preset.id === 'day';
    const u = this.gradePass.uniforms;
    u.uVignetteStrength.value = isAlpineDay ? 0.11 : preset.grade.vignette;
    u.uContrast.value = isAlpineDay ? 1.07 : preset.grade.contrast;
    u.uSaturation.value = isAlpineDay ? 1.08 : preset.grade.saturation;
    (u.uShadowTint.value as THREE.Vector3).set(...preset.grade.shadowTint);
    (u.uHighlightTint.value as THREE.Vector3).set(...preset.grade.highlightTint);
  }

  private applySkyAndEnvironment(preset: LightingPreset): void {
    // Swiss Alpine Pass ALWAYS uses crisp `THREE.Sky` as visual sky background (NEVER an HDRI with ground/roads!).
    // Optional pure-sky HDRI is applied strictly to `scene.environment` for vehicle reflections ONLY.
    if (this.atmosphereMode === 'alpine') {
      const isDay = preset.id === 'day';
      this.applySwissProceduralSky(
        isDay
          ? {
              sunOffset: ALPINE_SUN_OFFSET,
              turbidity: 1.8,
              rayleigh: 2.2,
              mieCoefficient: 0.004,
              mieDirectionalG: 0.72,
            }
          : {
              sunOffset: preset.sunOffset,
              turbidity: preset.skyShader.turbidity,
              rayleigh: preset.skyShader.rayleigh,
              mieCoefficient: preset.skyShader.mieCoefficient,
              mieDirectionalG: preset.skyShader.mieDirectionalG,
            },
      );

      if (isDay) {
        if (this.alpineHdriCache) {
          this.scene.environment = this.alpineHdriCache.envTarget.texture;
          this.scene.environmentIntensity = 0.92;
        } else if (!this.alpineHdriFailed && !this.alpineHdriInFlight) {
          this.loadAlpineHdri(preset);
        }
      }
      return;
    }

    const cached = this.skyCache.get(preset.id);
    if (cached) {
      this.mountCachedSky(cached, preset);
      return;
    }

    // Show physical Three.js Sky momentarily while the 4K HD sky texture loads
    this.applyProceduralSkyFallback(preset);

    if (!this.skyFailed.has(preset.id) && !this.skyInFlight.has(preset.id)) {
      this.loadPresetSkyTexture(preset);
    }
  }

  private applySwissProceduralSky(cfg: {
    sunOffset: readonly [number, number, number];
    turbidity: number;
    rayleigh: number;
    mieCoefficient: number;
    mieDirectionalG: number;
  }): void {
    const sunPosScaled = new THREE.Vector3(...cfg.sunOffset).normalize().multiplyScalar(450000);

    const configure = (skyObj: Sky): void => {
      const u = skyObj.material.uniforms;
      u.turbidity.value = cfg.turbidity;
      u.rayleigh.value = cfg.rayleigh;
      u.mieCoefficient.value = cfg.mieCoefficient;
      u.mieDirectionalG.value = cfg.mieDirectionalG;
      if (u.showSunDisc) {
        u.showSunDisc.value = 0.00025;
      }
      if (u.uSwissAzureBlend) {
        u.uSwissAzureBlend.value =
          this.activePreset.id === 'day'
            ? 0.76
            : this.activePreset.id === 'morning'
              ? 0.32
              : 0.1;
      }
      if (u.uTwilightFactor) {
        u.uTwilightFactor.value = this.activePreset.id === 'sunset' ? 0.16 : 0.0;
      }
      (u.sunPosition.value as THREE.Vector3).copy(sunPosScaled);
    };

    configure(this.fallbackSky);
    configure(this.skyBakeMesh);

    const nextEnvTarget = this.pmremGenerator.fromScene(this.skyBakeScene);
    if (this.fallbackEnvTarget) {
      this.fallbackEnvTarget.dispose();
    }
    this.fallbackEnvTarget = nextEnvTarget;

    this.fallbackSky.visible = true;
    this.scene.background = null; // Strict ban: NEVER set HDRI as scene.background on Alpine Pass!
    this.scene.environment = nextEnvTarget.texture;
    this.scene.environmentIntensity = 0.92;
  }

  private loadAlpineHdri(preset: LightingPreset): void {
    this.alpineHdriInFlight = true;
    this.rgbeLoader.setDataType(THREE.FloatType);
    fetch(ALPINE_HDRI_PATH)
      .then((res) => {
        const ct = res.headers.get('content-type') ?? '';
        if (!res.ok || ct.includes('text/html')) {
          throw new Error('Missing alpine HDRI');
        }
        return this.rgbeLoader.loadAsync(ALPINE_HDRI_PATH);
      })
      .then((hdrTex) => {
        this.alpineHdriInFlight = false;
        if (this.disposed) {
          hdrTex.dispose();
          return;
        }
        // Soft-clamp super-bright HDR sun disc pixels so UnrealBloomPass NEVER blows out white
        const imgData = hdrTex.image?.data as Float32Array | undefined;
        if (imgData && imgData instanceof Float32Array) {
          const cap = 2.6;
          for (let i = 0; i < imgData.length; i += 4) {
            const r = imgData[i];
            const g = imgData[i + 1];
            const b = imgData[i + 2];
            const mx = Math.max(r, g, b);
            if (mx > cap) {
              const s = cap / mx;
              imgData[i] = r * s;
              imgData[i + 1] = g * s;
              imgData[i + 2] = b * s;
            }
          }
          hdrTex.needsUpdate = true;
        }
        hdrTex.mapping = THREE.EquirectangularReflectionMapping;
        const envTarget = this.pmremGenerator.fromEquirectangular(hdrTex);
        this.alpineHdriCache = { background: hdrTex, envTarget };
        if (this.atmosphereMode === 'alpine' && this.activePreset.id === 'day') {
          // Strict rule: apply HDRI ONLY to `scene.environment` for vehicle reflections, NEVER `scene.background`!
          this.scene.background = null;
          this.fallbackSky.visible = true;
          this.scene.environment = envTarget.texture;
          this.scene.environmentIntensity = 0.92;
          void preset;
        }
      })
      .catch(() => {
        this.alpineHdriInFlight = false;
        this.alpineHdriFailed = true;
        console.info(
          `[Scene] Optional HDRI not found (${ALPINE_HDRI_PATH}) — using crisp 4K day sky fallback.`,
        );
      });
  }

  private mountCachedSky(
    cached: CachedSky,
    preset: LightingPreset,
    bgIntensityOverride?: number,
    envIntensityOverride?: number,
  ): void {
    this.fallbackSky.visible = false;
    this.scene.background = cached.background;
    this.scene.environment = cached.envTarget.texture;
    this.scene.backgroundIntensity = bgIntensityOverride ?? preset.skyBackgroundIntensity;
    this.scene.environmentIntensity = envIntensityOverride ?? preset.skyEnvironmentIntensity;
  }

  /**
   * Loads a 4K sRGB Equirectangular HD Sky Texture via `THREE.TextureLoader`,
   * sets it directly as `scene.background` (crisp cumulus clouds, zero bloom washout)
   * and bakes a smooth prefiltered PMREM environment map for car/road reflections.
   */
  private loadPresetSkyTexture(preset: LightingPreset): void {
    this.skyInFlight.add(preset.id);

    this.textureLoader.load(
      preset.skyTexturePath,
      (skyTex) => {
        this.skyInFlight.delete(preset.id);
        if (this.disposed) {
          skyTex.dispose();
          return;
        }

        skyTex.mapping = THREE.EquirectangularReflectionMapping;
        skyTex.colorSpace = THREE.SRGBColorSpace;
        skyTex.minFilter = THREE.LinearFilter;
        skyTex.magFilter = THREE.LinearFilter;
        skyTex.generateMipmaps = false;
        skyTex.needsUpdate = true;

        const envTarget = this.pmremGenerator.fromEquirectangular(skyTex);
        const entry: CachedSky = { background: skyTex, envTarget };
        this.skyCache.set(preset.id, entry);

        // Guard against race conditions if the user switched modes while downloading
        if (this.activePreset.id === preset.id) {
          const isAlpineDay = this.atmosphereMode === 'alpine' && preset.id === 'day';
          this.mountCachedSky(
            entry,
            preset,
            isAlpineDay ? 0.95 : undefined,
            isAlpineDay ? 0.9 : undefined,
          );
        }
      },
      undefined,
      () => {
        this.skyInFlight.delete(preset.id);
        this.skyFailed.add(preset.id);
        // Physical Three.js Sky fallback remains active cleanly
      },
    );
  }

  /**
   * Configures Three.js `Sky` physical atmosphere shader (`turbidity`, `rayleigh`,
   * `mieCoefficient`, `mieDirectionalG`, and `sunPosition`) as an instant zero-crash fallback.
   */
  private applyProceduralSkyFallback(preset: LightingPreset): void {
    const sunDir = new THREE.Vector3(...preset.sunOffset).normalize();

    // Keep procedural fallback sky free of HDR bloom-blowing sun disc spikes
    const syncSkyUniforms = (skyObj: Sky): void => {
      const uniforms = skyObj.material.uniforms;
      uniforms.turbidity.value = Math.min(preset.skyShader.turbidity, 3.2);
      uniforms.rayleigh.value = Math.min(preset.skyShader.rayleigh, 1.8);
      uniforms.mieCoefficient.value = Math.min(preset.skyShader.mieCoefficient, 0.002);
      uniforms.mieDirectionalG.value = Math.min(preset.skyShader.mieDirectionalG, 0.72);
      if (uniforms.showSunDisc) {
        uniforms.showSunDisc.value = 0.00035;
      }
      (uniforms.sunPosition.value as THREE.Vector3).copy(sunDir);
    };

    syncSkyUniforms(this.fallbackSky);
    syncSkyUniforms(this.skyBakeMesh);

    const nextEnvTarget = this.pmremGenerator.fromScene(this.skyBakeScene);
    if (this.fallbackEnvTarget) {
      this.fallbackEnvTarget.dispose();
    }
    this.fallbackEnvTarget = nextEnvTarget;

    this.fallbackSky.visible = true;
    this.scene.background = null;
    this.scene.environment = nextEnvTarget.texture;
    this.scene.environmentIntensity = 0.85;
  }

  private disposeEnvironmentTextures(): void {
    if (this.fallbackEnvTarget) {
      this.fallbackEnvTarget.dispose();
      this.fallbackEnvTarget = null;
    }
    if (this.alpineHdriCache) {
      this.alpineHdriCache.envTarget.dispose();
      this.alpineHdriCache.background.dispose();
      this.alpineHdriCache = null;
    }
    for (const cached of this.skyCache.values()) {
      cached.envTarget.dispose();
      cached.background.dispose();
    }
    this.skyCache.clear();
  }

  private createGridTexture(): THREE.CanvasTexture {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    if (ctx) {
      ctx.fillStyle = '#2d3138';
      ctx.fillRect(0, 0, size, size);

      const subStep = size / 10;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i < 10; i++) {
        const pos = Math.round(i * subStep) + 0.5;
        ctx.moveTo(pos, 0);
        ctx.lineTo(pos, size);
        ctx.moveTo(0, pos);
        ctx.lineTo(size, pos);
      }
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.lineWidth = 2;
      ctx.strokeRect(1, 1, size - 2, size - 2);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    const repeats = GROUND_SIZE / GRID_TILE_METERS;
    texture.repeat.set(repeats, repeats);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(16, this.renderer.capabilities.getMaxAnisotropy());
    texture.needsUpdate = true;

    return texture;
  }
}
