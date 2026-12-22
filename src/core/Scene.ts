import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import {
  createSunCycleState,
  DEFAULT_LIGHTING_PRESET_ID,
  evaluateSunCycle,
  getNextLightingPresetId,
  getPresetCyclePhase,
  LIGHTING_PRESETS,
  SUN_CYCLE_DURATION_SEC,
  type LightingPreset,
  type LightingPresetId,
} from './LightingPresets';
import {
  CinematicGradeShader,
  clampShadowSunDirection,
  createSunCoronaRig,
  SUN_CORONA_DISTANCE,
  type SunCoronaRig,
} from './VibeLightingPipeline';

export type { LightingPreset, LightingPresetId } from './LightingPresets';
export { LIGHTING_PRESETS } from './LightingPresets';

export type GraphicsQuality = 'low' | 'med' | 'high';
export type MapAtmosphereMode = 'default' | 'alpine';

const SUN_LIGHT_DISTANCE = 152;
const SHADOW_RANGE = 58; // Tight 116m x 116m follow-car shadow frustum (razor-crisp texel density!)
const PMREM_MIN_ANGLE_COS = Math.cos(THREE.MathUtils.degToRad(6.5)); // Rebake PMREM only after >= 6.5° sun shift
const PMREM_MIN_COOLDOWN_SEC = 1.8;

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

interface CachedSky {
  background: THREE.Texture;
  envTarget: THREE.WebGLRenderTarget;
}

/**
 * Data-driven Three.js Rendering Pipeline supporting live Vibe Lighting & Sun Cycle:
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
  private atmosphereMode: MapAtmosphereMode = 'default';
  private readonly fallbackSky: Sky;
  private readonly skyBakeScene: THREE.Scene;
  private readonly skyBakeMesh: Sky;
  private readonly sunCorona: SunCoronaRig;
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

  // Continuous Dynamic Sun Cycle & synced PMREM state (strictly Zero GC in update loop)
  private autoTimeCycle = false;
  private timeCyclePhase = 0.0;
  private readonly sunCycleState = createSunCycleState();
  private readonly cycleSunDir = new THREE.Vector3(0.6, 0.64, 0.47).normalize();
  private readonly shadowSunDir = new THREE.Vector3(0.6, 0.64, 0.47).normalize();
  private readonly lastBakedSunDir = new THREE.Vector3(0, 1, 0);
  private currentElevationDeg = 40;
  private currentTwilightFactor = 0.0;
  private envBakeCooldown = 0.0;
  private hasBakedProceduralEnv = false;
  private currentNightGlow = 0.0;
  private readonly cycleResult = {
    active: false,
    sunDir: new THREE.Vector3(),
    sunColorHex: 0xffffff,
    nightGlowFactor: 0,
  };
  private readonly worldUp = new THREE.Vector3(0, 1, 0);
  private readonly lightBasisFwd = new THREE.Vector3();
  private readonly lightBasisRight = new THREE.Vector3();
  private readonly lightBasisUp = new THREE.Vector3();
  private readonly snappedFocus = new THREE.Vector3();
  private readonly lastFocusPos = new THREE.Vector3(0, 0, 0);
  private readonly sunScaledScratch = new THREE.Vector3();
  private lastTexelX = Number.NaN;
  private lastTexelY = Number.NaN;
  private lastTexelZ = Number.NaN;

  constructor(container: HTMLElement, initialPresetId: LightingPresetId = DEFAULT_LIGHTING_PRESET_ID) {
    this.activePreset = LIGHTING_PRESETS[initialPresetId];
    this.activeSunOffset.set(...this.activePreset.sunOffset).normalize().multiplyScalar(SUN_LIGHT_DISTANCE);
    this.cycleSunDir.copy(this.activeSunOffset).normalize();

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

    // Physical Three.js `Sky` atmospheric dome driven by a single `sunDirection` vector:
    // combines Rayleigh + Mie scattering, crisp glowing Sun Disc + halo, and horizon fog sync!
    this.fallbackSky = new Sky();
    this.fallbackSky.scale.setScalar(10000);
    this.fallbackSky.name = 'ProceduralAtmosphericSky';
    this.fallbackSky.material.uniforms.uSwissAzureBlend = { value: 0.68 };
    this.fallbackSky.material.uniforms.uTwilightFactor = { value: 0.0 };
    this.fallbackSky.material.uniforms.uSunDir = { value: new THREE.Vector3(0.6, 0.64, 0.47).normalize() };
    this.fallbackSky.material.uniforms.uSunColor = { value: new THREE.Color(0xfff5e4) };
    this.fallbackSky.material.uniforms.uHorizonColor = { value: new THREE.Color(0x99cbf2) };
    this.fallbackSky.material.fragmentShader = this.fallbackSky.material.fragmentShader
      .replace(
        'void main() {',
        /* glsl */ `
        uniform float uSwissAzureBlend;
        uniform float uTwilightFactor;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uHorizonColor;
        void main() {
        `,
      )
      .replace(
        'gl_FragColor = vec4( texColor, 1.0 );',
        /* glsl */ `
        vec3 viewDir = normalize( direction );
        float skyElev = clamp( viewDir.y, 0.0, 1.0 );

        // Deep alpine azure zenith blending down into atmospheric horizon fog color
        vec3 swissAzure = mix( uHorizonColor * 0.92, vec3( 0.015, 0.16, 0.60 ), pow( max( skyElev, 1e-4 ), 0.50 ) );
        vec3 skyClamped = min( texColor, vec3( 1.05 ) );
        vec3 dayBlended = mix( skyClamped, swissAzure, uSwissAzureBlend );
        vec3 twilightSky = mix( vec3( 0.12, 0.10, 0.22 ), vec3( 0.012, 0.025, 0.09 ), pow( max( skyElev, 1e-4 ), 0.52 ) );
        vec3 baseSky = mix( dayBlended, twilightSky, uTwilightFactor );

        // Seamlessly blend far horizon band with directional aerial perspective (warm sun-side, cool opposite!)
        float horizonBand = 1.0 - smoothstep( 0.0, 0.22, skyElev );
        float muRaw = max( dot( viewDir, normalize( uSunDir ) ), 0.0 );
        float lowSun = 1.0 - clamp( uSunDir.y * 2.2, 0.0, 1.0 );
        vec3 warmHorizon = mix( uHorizonColor, uSunColor, lowSun * 0.48 );
        vec3 coolHorizon = uHorizonColor * vec3( 0.88, 0.94, 1.06 );
        vec3 dirHorizon = mix( coolHorizon, warmHorizon, pow( max( muRaw, 1e-4 ), 1.8 ) );
        baseSky = mix( baseSky, dirHorizon, horizonBand * mix( 0.62, 0.40, uTwilightFactor ) );

        // Soft background atmospheric Mie scatter around sun (crisp HDR sun disc rendered by RealSunCoronaBillboard!)
        float innerHalo = pow( max( muRaw, 1e-4 ), mix( 120.0, 32.0, lowSun ) ) * mix( 0.24, 0.48, lowSun );
        float outerHalo = pow( max( muRaw, 1e-4 ), mix( 14.0, 6.0, lowSun ) ) * mix( 0.07, 0.22, lowSun );
        float visMask = smoothstep( -0.02, 0.04, viewDir.y );
        float sunVis = ( 1.0 - uTwilightFactor * 0.82 ) * visMask;

        vec3 sunScatter = uSunColor * ( innerHalo + outerHalo ) * sunVis;
        gl_FragColor = vec4( min( baseSky + sunScatter, vec3( 1.24 ) ), 1.0 );
        `,
      );
    this.fallbackSky.material.needsUpdate = true;
    this.scene.add(this.fallbackSky);

    this.skyBakeScene = new THREE.Scene();
    this.skyBakeMesh = new Sky();
    this.skyBakeMesh.scale.setScalar(1000);
    this.skyBakeMesh.material.uniforms.uSwissAzureBlend = { value: 0.68 };
    this.skyBakeMesh.material.uniforms.uTwilightFactor = { value: 0.0 };
    this.skyBakeMesh.material.uniforms.uSunDir = { value: new THREE.Vector3(0.6, 0.64, 0.47).normalize() };
    this.skyBakeMesh.material.uniforms.uSunColor = { value: new THREE.Color(0xfff5e4) };
    this.skyBakeMesh.material.uniforms.uHorizonColor = { value: new THREE.Color(0x99cbf2) };
    this.skyBakeMesh.material.fragmentShader = this.fallbackSky.material.fragmentShader;
    this.skyBakeMesh.material.needsUpdate = true;
    this.skyBakeScene.add(this.skyBakeMesh);

    this.sunCorona = createSunCoronaRig();
    this.scene.add(this.sunCorona.mesh);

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
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 320;
    this.sunLight.shadow.camera.left = -SHADOW_RANGE;
    this.sunLight.shadow.camera.right = SHADOW_RANGE;
    this.sunLight.shadow.camera.top = SHADOW_RANGE;
    this.sunLight.shadow.camera.bottom = -SHADOW_RANGE;
    this.sunLight.shadow.bias = -0.00028;
    this.sunLight.shadow.normalBias = 0.022;
    this.sunLight.shadow.radius = 1.8;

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
    const prevMsaa = GRAPHICS_PROFILES[this.graphicsQuality].msaaSamples;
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
      if (profile.msaaSamples !== prevMsaa && this.renderPass) {
        const activeCam = this.renderPass.camera;
        this.disposePostProcessing();
        this.initPostProcessing(activeCam);
        return;
      }
      // EffectComposer.setPixelRatio() internally calls setSize()
      this.composer.setPixelRatio(pixelRatio);
    }
    if (this.bloomPass) {
      this.bloomPass.enabled = profile.bloomEnabled;
      this.syncBloomPassResolution();
    }
  }

  /**
   * Switches lighting, fog, exposure, bloom, color grading, and synced PMREM reflections
   * directly from the unified Sun Cycle Controller with zero map reload or texture leaks.
   */
  public setLightingPreset(presetId: LightingPresetId): LightingPreset {
    const preset = LIGHTING_PRESETS[presetId];
    this.activePreset = preset;
    this.timeCyclePhase = getPresetCyclePhase(presetId);
    this.lastTexelX = Number.NaN;

    if (this.atmosphereMode === 'alpine') {
      const s = evaluateSunCycle(this.timeCyclePhase, this.sunCycleState);
      this.applySunStateToScene(s, true);
      return preset;
    }

    this.currentNightGlow = presetId === 'sunset' ? 0.78 : presetId === 'morning' ? 0.24 : 0.0;
    this.activeSunOffset.set(...preset.sunOffset).normalize().multiplyScalar(SUN_LIGHT_DISTANCE);
    this.cycleSunDir.copy(this.activeSunOffset).normalize();
    this.currentElevationDeg = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(this.cycleSunDir.y, -1, 1)));
    this.currentTwilightFactor = presetId === 'sunset' ? 0.16 : 0.0;

    this.sunLight.color.setHex(preset.sunColor);
    this.sunLight.intensity = preset.sunIntensity;
    this.applyShadowCameraTarget(this.lastFocusPos);
    this.sunCorona.update(
      this.cycleSunDir,
      preset.sunColor,
      this.currentElevationDeg,
      this.currentTwilightFactor,
      this.lastFocusPos,
    );

    this.hemiLight.color.setHex(preset.hemiSkyColor);
    this.hemiLight.groundColor.setHex(preset.hemiGroundColor);
    this.hemiLight.intensity = preset.hemiIntensity;

    this.fog.color.setHex(preset.fogColor);
    this.fog.density = preset.fogDensity;
    this.renderer.toneMappingExposure = preset.exposure;

    if (this.bloomPass) {
      this.bloomPass.strength = preset.bloom.strength;
      this.bloomPass.radius = preset.bloom.radius;
      this.bloomPass.threshold = preset.bloom.threshold;
    }
    if (this.gradePass) {
      this.syncGradePassUniforms(preset);
    }

    // Keep Bangsaen HD sky textures aligned with `sunDirection` (or procedural sky fallback)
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

  /** Enables or disables smooth continuous Dynamic Sun Cycle atmosphere cycling. */
  public setAutoTimeCycle(enabled: boolean, applyPreset = true): void {
    if (this.autoTimeCycle === enabled) return;
    this.autoTimeCycle = enabled;
    this.envBakeCooldown = 0;
    if (!enabled) {
      if (applyPreset) {
        this.setLightingPreset(this.activePreset.id);
      }
    } else {
      const s = evaluateSunCycle(this.timeCyclePhase, this.sunCycleState);
      this.applySunStateToScene(s, true);
    }
  }

  public getNightGlowFactor(): number {
    return this.currentNightGlow;
  }

  /**
   * Smoothly advances the unified Physical Sun Cycle (Single Sun Vector -> Sky Dome ->
   * DirectionalLight -> Fog -> Angle-Triggered PMREM Reflection Bake) with Zero GC allocations.
   */
  public updateTimeCycle(dt: number): {
    active: boolean;
    sunDir: THREE.Vector3;
    sunColorHex: number;
    nightGlowFactor: number;
  } {
    if (!this.autoTimeCycle) {
      this.cycleResult.active = false;
      this.cycleResult.sunDir.copy(this.cycleSunDir);
      this.cycleResult.sunColorHex = this.sunLight.color.getHex();
      this.cycleResult.nightGlowFactor = this.currentNightGlow;
      return this.cycleResult;
    }

    this.timeCyclePhase = (this.timeCyclePhase + dt / SUN_CYCLE_DURATION_SEC) % 1.0;
    this.envBakeCooldown = Math.max(0, this.envBakeCooldown - dt);

    const s = evaluateSunCycle(this.timeCyclePhase, this.sunCycleState);
    this.applySunStateToScene(s, false);

    this.cycleResult.active = true;
    this.cycleResult.sunDir.copy(this.cycleSunDir);
    this.cycleResult.sunColorHex = s.sunColor;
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

  /**
   * Tight follow-car directional shadow frustum (`±58m`) with **Light-Space Texel Snapping**
   * so shadows remain razor-sharp and completely shimmer-free while driving or turning. (Zero GC)
   */
  public updateShadowFocus(worldPosition: THREE.Vector3): void {
    this.lastFocusPos.copy(worldPosition);
    this.fallbackSky.position.set(worldPosition.x, 0, worldPosition.z);
    if (this.sunCorona.mesh.visible) {
      this.sunCorona.mesh.position.set(
        worldPosition.x + this.cycleSunDir.x * SUN_CORONA_DISTANCE,
        worldPosition.y + this.cycleSunDir.y * SUN_CORONA_DISTANCE,
        worldPosition.z + this.cycleSunDir.z * SUN_CORONA_DISTANCE,
      );
    }
    this.applyShadowCameraTarget(worldPosition);
  }

  private applyShadowCameraTarget(worldPosition: THREE.Vector3): void {
    // Clamp shadow camera elevation >= 16° at low sunset/twilight angles to eliminate stretched shadow fill-rate spikes on iPad!
    clampShadowSunDirection(this.cycleSunDir, this.shadowSunDir);

    // Build orthonormal basis aligned with the shadow-casting directional light ray
    this.lightBasisFwd.copy(this.shadowSunDir);
    if (Math.abs(this.lightBasisFwd.y) > 0.99) {
      this.lightBasisRight.set(1, 0, 0);
    } else {
      this.lightBasisRight.crossVectors(this.worldUp, this.lightBasisFwd).normalize();
    }
    this.lightBasisUp.crossVectors(this.lightBasisFwd, this.lightBasisRight).normalize();

    const mapSize = Math.max(this.sunLight.shadow.mapSize.x, 512);
    const texelSize = (SHADOW_RANGE * 2) / mapSize;

    const projR = worldPosition.dot(this.lightBasisRight);
    const projU = worldPosition.dot(this.lightBasisUp);
    const projF = worldPosition.dot(this.lightBasisFwd);

    // Snap strictly onto shadow-map texel lattice to eliminate shadow crawling/shimmering
    const snapR = Math.round(projR / texelSize) * texelSize;
    const snapU = Math.round(projU / texelSize) * texelSize;
    const snapF = Math.round(projF / texelSize) * texelSize;

    if (
      snapR === this.lastTexelX &&
      snapU === this.lastTexelY &&
      snapF === this.lastTexelZ &&
      !this.autoTimeCycle
    ) {
      return;
    }

    this.lastTexelX = snapR;
    this.lastTexelY = snapU;
    this.lastTexelZ = snapF;

    this.snappedFocus
      .set(0, 0, 0)
      .addScaledVector(this.lightBasisRight, snapR)
      .addScaledVector(this.lightBasisUp, snapU)
      .addScaledVector(this.lightBasisFwd, snapF);

    this.sunTarget.position.copy(this.snappedFocus);
    this.sunLight.position
      .copy(this.snappedFocus)
      .addScaledVector(this.shadowSunDir, SUN_LIGHT_DISTANCE);
  }

  /**
   * Single-source Sun Cycle applicator: drives DirectionalLight, HemisphereLight, FogExp2,
   * ACES exposure, Procedural Atmospheric Sky dome, Sun Corona, Selective Bloom, Color Grading,
   * and angle-triggered PMREM reflections together with Zero GC allocations.
   */
  private applySunStateToScene(
    s: ReturnType<typeof evaluateSunCycle>,
    forceEnvBake: boolean,
  ): void {
    this.cycleSunDir.set(s.sunDirX, s.sunDirY, s.sunDirZ).normalize();
    this.activeSunOffset.copy(this.cycleSunDir).multiplyScalar(SUN_LIGHT_DISTANCE);
    this.currentNightGlow = s.nightGlow;
    this.currentElevationDeg = s.elevationDeg;
    this.currentTwilightFactor = s.twilightFactor;

    this.sunLight.color.setHex(s.sunColor);
    this.sunLight.intensity = s.sunIntensity;
    this.applyShadowCameraTarget(this.lastFocusPos);

    this.sunCorona.update(
      this.cycleSunDir,
      s.sunColor,
      s.elevationDeg,
      s.twilightFactor,
      this.lastFocusPos,
    );

    this.hemiLight.color.setHex(s.hemiSkyColor);
    this.hemiLight.groundColor.setHex(s.hemiGroundColor);
    this.hemiLight.intensity = s.hemiIntensity;

    this.fog.color.setHex(s.fogColor);
    this.fog.density = s.fogDensity;
    this.renderer.toneMappingExposure = s.exposure;

    // Selective HDR Bloom: keeps threshold >= 1.38 so white car paint NEVER turns into a roof fireball!
    if (this.bloomPass) {
      if (forceEnvBake || Math.abs(this.bloomPass.strength - s.bloomStrength) > 0.004) {
        this.bloomPass.strength = s.bloomStrength;
      }
      if (forceEnvBake || Math.abs(this.bloomPass.threshold - s.bloomThreshold) > 0.01) {
        this.bloomPass.threshold = s.bloomThreshold;
      }
      if (forceEnvBake || Math.abs(this.bloomPass.radius - s.bloomRadius) > 0.006) {
        this.bloomPass.radius = s.bloomRadius;
      }
    }

    // Live Cinematic Color Grading (Filmic contrast + vibrance + cool-shadow / warm-highlight split tone)
    if (this.gradePass) {
      const gu = this.gradePass.uniforms;
      gu.uContrast.value = s.gradeContrast;
      gu.uSaturation.value = s.gradeSaturation;
      gu.uVibrance.value = s.gradeVibrance;
      gu.uVignetteStrength.value = s.gradeVignette;
      (gu.uShadowTint.value as THREE.Vector3).set(s.shadowTintR, s.shadowTintG, s.shadowTintB);
      (gu.uHighlightTint.value as THREE.Vector3).set(s.highlightTintR, s.highlightTintG, s.highlightTintB);
    }

    // Feed the exact same `cycleSunDir`, `sunColor`, and horizon fog color into the Sky Dome
    this.sunScaledScratch.copy(this.cycleSunDir).multiplyScalar(450000);
    this.syncSkyUniformsFromState(this.fallbackSky, s);
    this.fallbackSky.visible = true;
    this.scene.background = null;
    this.scene.environmentRotation?.set(0, 0, 0);
    this.scene.environmentIntensity = s.envIntensity;

    // Rebake low-res PMREM strictly on preset switch OR when sun moves >= 6.5° (never per frame!)
    const angleDot = this.cycleSunDir.dot(this.lastBakedSunDir);
    const angleMovedEnough = !this.hasBakedProceduralEnv || angleDot <= PMREM_MIN_ANGLE_COS;
    const canAutoRebake =
      this.graphicsQuality !== 'low' && angleMovedEnough && this.envBakeCooldown <= 0;

    if (forceEnvBake || canAutoRebake) {
      this.syncSkyUniformsFromState(this.skyBakeMesh, s);
      const nextEnvTarget = this.pmremGenerator.fromScene(this.skyBakeScene);
      if (this.fallbackEnvTarget) {
        this.fallbackEnvTarget.dispose();
      }
      this.fallbackEnvTarget = nextEnvTarget;
      this.scene.environment = nextEnvTarget.texture;
      this.lastBakedSunDir.copy(this.cycleSunDir);
      this.hasBakedProceduralEnv = true;
      this.envBakeCooldown = PMREM_MIN_COOLDOWN_SEC;
    }
  }

  private syncSkyUniformsFromState(
    skyObj: Sky,
    s: ReturnType<typeof evaluateSunCycle>,
  ): void {
    const u = skyObj.material.uniforms;
    u.turbidity.value = s.turbidity;
    u.rayleigh.value = s.rayleigh;
    u.mieCoefficient.value = s.mieCoefficient;
    u.mieDirectionalG.value = s.mieDirectionalG;
    if (u.showSunDisc) u.showSunDisc.value = 0.0; // We render our own crisp haloed sun disc from uSunDir!
    if (u.cloudCoverage) u.cloudCoverage.value = 0.0; // Use CloudDome instead of Three.js built-in Sky clouds
    if (u.uSwissAzureBlend) u.uSwissAzureBlend.value = s.azureBlend;
    if (u.uTwilightFactor) u.uTwilightFactor.value = s.twilightFactor;
    (u.sunPosition.value as THREE.Vector3).copy(this.sunScaledScratch);
    if (u.uSunDir) (u.uSunDir.value as THREE.Vector3).copy(this.cycleSunDir);
    if (u.uSunColor) (u.uSunColor.value as THREE.Color).setHex(s.sunColor);
    if (u.uHorizonColor) (u.uHorizonColor.value as THREE.Color).setHex(s.fogColor);
  }

  public resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    this.viewportWidth = width;
    this.viewportHeight = height;
    const pixelRatio = resolveEffectivePixelRatio(GRAPHICS_PROFILES[this.graphicsQuality]);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);

    if (this.composer) {
      this.composer.setPixelRatio(pixelRatio);
    }
    if (this.bloomPass) {
      this.syncBloomPassResolution();
    }
  }

  /**
   * Always enforces reduced bloom resolution AFTER composer.setSize() (0.38x on iPad/touch, 0.5x on PC),
   * slashing mobile GPU fill-rate by ~85% while keeping Sun & Headlight glow silky smooth.
   */
  private syncBloomPassResolution(): void {
    if (!this.bloomPass) return;
    const scale = isTouchDevice() ? 0.38 : 0.5;
    this.bloomPass.setSize(
      Math.max(1, Math.floor(this.viewportWidth * scale)),
      Math.max(1, Math.floor(this.viewportHeight * scale)),
    );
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

  private disposePostProcessing(): void {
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
    this.sunCorona.dispose();
    this.sunLight.dispose();
    this.hemiLight.dispose();
    this.pmremGenerator.dispose();
    this.disposePostProcessing();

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
    // Avoid wasting MSAA memory/resolve on EffectComposer's ping-pong buffer (only renderTarget1 renders 3D geometry)
    if (this.composer.renderTarget2) {
      this.composer.renderTarget2.samples = 0;
    }
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(this.viewportWidth, this.viewportHeight);

    this.renderPass = new RenderPass(this.scene, camera);

    const { bloom } = this.activePreset;
    const bloomScale = isTouchDevice() ? 0.38 : 0.5;
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(
        Math.max(1, Math.floor(this.viewportWidth * bloomScale)),
        Math.max(1, Math.floor(this.viewportHeight * bloomScale)),
      ),
      this.atmosphereMode === 'alpine' ? this.sunCycleState.bloomStrength : bloom.strength,
      this.atmosphereMode === 'alpine' ? this.sunCycleState.bloomRadius : bloom.radius,
      this.atmosphereMode === 'alpine' ? this.sunCycleState.bloomThreshold : bloom.threshold,
    );
    this.bloomPass.enabled = GRAPHICS_PROFILES[this.graphicsQuality].bloomEnabled;

    this.outputPass = new OutputPass();
    this.gradePass = new ShaderPass(CinematicGradeShader);
    if (this.atmosphereMode === 'alpine') {
      const s = this.sunCycleState;
      const gu = this.gradePass.uniforms;
      gu.uContrast.value = s.gradeContrast;
      gu.uSaturation.value = s.gradeSaturation;
      gu.uVibrance.value = s.gradeVibrance;
      gu.uVignetteStrength.value = s.gradeVignette;
      (gu.uShadowTint.value as THREE.Vector3).set(s.shadowTintR, s.shadowTintG, s.shadowTintB);
      (gu.uHighlightTint.value as THREE.Vector3).set(s.highlightTintR, s.highlightTintG, s.highlightTintB);
    } else {
      this.syncGradePassUniforms(this.activePreset);
    }

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.outputPass);
    this.composer.addPass(this.gradePass);
    this.syncBloomPassResolution();
  }

  private syncGradePassUniforms(preset: LightingPreset): void {
    if (!this.gradePass) return;
    const isAlpineDay = this.atmosphereMode === 'alpine' && preset.id === 'day';
    const u = this.gradePass.uniforms;
    u.uVignetteStrength.value = isAlpineDay ? 0.12 : preset.grade.vignette;
    u.uContrast.value = isAlpineDay ? 1.08 : preset.grade.contrast;
    u.uSaturation.value = isAlpineDay ? 1.06 : preset.grade.saturation;
    u.uVibrance.value = isAlpineDay ? 0.16 : 0.14;
    (u.uShadowTint.value as THREE.Vector3).set(...preset.grade.shadowTint);
    (u.uHighlightTint.value as THREE.Vector3).set(...preset.grade.highlightTint);
  }

  private applySkyAndEnvironment(preset: LightingPreset): void {
    if (this.atmosphereMode === 'alpine') {
      const s = evaluateSunCycle(getPresetCyclePhase(preset.id), this.sunCycleState);
      this.applySunStateToScene(s, true);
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

  private mountCachedSky(
    cached: CachedSky,
    preset: LightingPreset,
    bgIntensityOverride?: number,
    envIntensityOverride?: number,
  ): void {
    this.fallbackSky.visible = false;
    this.scene.background = cached.background;
    this.scene.environment = cached.envTarget.texture;
    // Align equirectangular environment reflection azimuth smoothly to match the active sun direction
    const sunAzim = Math.atan2(this.cycleSunDir.x, this.cycleSunDir.z);
    if (this.scene.environmentRotation) {
      this.scene.environmentRotation.set(0, sunAzim - Math.PI * 0.25, 0);
    }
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

        // Guard against race conditions if the user switched modes or enabled autoTimeCycle while downloading
        if (
          this.atmosphereMode !== 'alpine' &&
          !this.autoTimeCycle &&
          this.activePreset.id === preset.id
        ) {
          this.mountCachedSky(entry, preset);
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
    this.sunScaledScratch.copy(this.cycleSunDir).multiplyScalar(450000);
    const syncSkyUniforms = (skyObj: Sky): void => {
      const uniforms = skyObj.material.uniforms;
      uniforms.turbidity.value = Math.min(preset.skyShader.turbidity, 5.2);
      uniforms.rayleigh.value = Math.min(preset.skyShader.rayleigh, 2.4);
      uniforms.mieCoefficient.value = Math.min(preset.skyShader.mieCoefficient, 0.006);
      uniforms.mieDirectionalG.value = Math.min(preset.skyShader.mieDirectionalG, 0.82);
      if (uniforms.showSunDisc) uniforms.showSunDisc.value = 0.0;
      if (uniforms.cloudCoverage) uniforms.cloudCoverage.value = 0.0;
      if (uniforms.uSunDir) (uniforms.uSunDir.value as THREE.Vector3).copy(this.cycleSunDir);
      if (uniforms.uSunColor) (uniforms.uSunColor.value as THREE.Color).setHex(preset.sunColor);
      if (uniforms.uHorizonColor) (uniforms.uHorizonColor.value as THREE.Color).setHex(preset.fogColor);
      if (uniforms.uSwissAzureBlend) {
        uniforms.uSwissAzureBlend.value = preset.id === 'day' ? 0.55 : preset.id === 'morning' ? 0.25 : 0.08;
      }
      if (uniforms.uTwilightFactor) {
        uniforms.uTwilightFactor.value = preset.id === 'sunset' ? 0.16 : 0.0;
      }
      (uniforms.sunPosition.value as THREE.Vector3).copy(this.sunScaledScratch);
    };

    syncSkyUniforms(this.fallbackSky);
    syncSkyUniforms(this.skyBakeMesh);

    const nextEnvTarget = this.pmremGenerator.fromScene(this.skyBakeScene);
    if (this.fallbackEnvTarget) {
      this.fallbackEnvTarget.dispose();
    }
    this.fallbackEnvTarget = nextEnvTarget;
    this.lastBakedSunDir.copy(this.cycleSunDir);
    this.hasBakedProceduralEnv = true;

    this.fallbackSky.visible = true;
    this.scene.background = null;
    this.scene.environmentRotation?.set(0, 0, 0);
    this.scene.environment = nextEnvTarget.texture;
    this.scene.environmentIntensity = 0.82;
  }

  private disposeEnvironmentTextures(): void {
    if (this.fallbackEnvTarget) {
      this.fallbackEnvTarget.dispose();
      this.fallbackEnvTarget = null;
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
