import * as THREE from 'three';
import {
  DEFAULT_LIGHTING_PRESET_ID,
  LIGHTING_PRESETS,
  type LightingPreset,
} from '../core/LightingPresets';

export interface CoastalWaterOptions {
  preset?: LightingPreset;
}

const VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldPos;

void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uDeepColor;
uniform vec3 uShallowColor;
uniform vec3 uSkyZenithColor;
uniform vec3 uSkyHorizonColor;
uniform vec3 uFogColor;
uniform float uFogDensity;

varying vec3 vWorldPos;

// Smooth 2D value noise (periodic-free, zero grid moire artifacts)
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);

  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));

  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Multi-octave directional coastal swell height field
float waveHeight(vec2 p, float detailFade) {
  vec2 p1 = p * 0.055 + vec2(uTime * 0.32, uTime * 0.14);
  vec2 p2 = p * 0.12 - vec2(uTime * 0.24, -uTime * 0.28);
  float h = valueNoise(p1) * 0.65 + valueNoise(p2) * 0.35;

  // Higher-frequency capillary ripples gently fade out with distance to prevent aliasing/moire
  if (detailFade > 0.01) {
    vec2 p3 = p * 0.28 + vec2(-uTime * 0.45, uTime * 0.38);
    h += (valueNoise(p3) - 0.5) * 0.24 * detailFade;
  }
  return h;
}

void main() {
  vec3 viewVec = cameraPosition - vWorldPos;
  float viewDist = length(viewVec);
  vec3 V = viewVec / max(viewDist, 0.0001);

  // Distance attenuation of small ripples guarantees zero moire at any altitude or grazing angle
  float detailFade = clamp(1.0 - smoothstep(90.0, 520.0, viewDist), 0.0, 1.0);
  float normalStrength = mix(0.08, 0.38, detailFade);

  float eps = mix(1.4, 0.45, detailFade);
  float hC = waveHeight(vWorldPos.xz, detailFade);
  float hX = waveHeight(vWorldPos.xz + vec2(eps, 0.0), detailFade);
  float hZ = waveHeight(vWorldPos.xz + vec2(0.0, eps), detailFade);

  vec3 N = normalize(vec3((hC - hX) * normalStrength, 1.0, (hC - hZ) * normalStrength));

  // Schlick Fresnel reflection
  float NdotV = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = 0.04 + 0.96 * pow(max(1.0 - NdotV, 1e-4), 4.4);

  // Reflected Golden Hour sky gradient
  vec3 R = reflect(-V, N);
  float skyElev = clamp(R.y, 0.0, 1.0);
  vec3 skyReflect = mix(uSkyHorizonColor, uSkyZenithColor, pow(max(skyElev, 1e-4), 0.65));

  // Add subtle warm western sun glow to reflected sky
  float sunAlign = max(dot(R, uSunDir), 0.0);
  skyReflect += uSunColor * pow(max(sunAlign, 1e-4), 10.0) * 0.28;

  // Base tropical Gulf of Thailand teal-blue water body
  vec3 waterBody = mix(uDeepColor, uShallowColor, clamp(hC * 0.55 + (1.0 - NdotV) * 0.25, 0.0, 1.0));
  vec3 color = mix(waterBody, skyReflect, clamp(fresnel * 0.92, 0.0, 0.94));

  // Crisp shimmering sun glints on wave crests
  float specTight = pow(max(sunAlign, 1e-4), 220.0) * 1.15;
  float specBroad = pow(max(sunAlign, 1e-4), 36.0) * 0.22;
  color += uSunColor * (specTight + specBroad);

  // Exponential-squared distance fog matching THREE.FogExp2 in Scene.ts
  float fogDist = uFogDensity * viewDist;
  float fogFactor = clamp(1.0 - exp(-fogDist * fogDist), 0.0, 1.0);
  color = mix(color, uFogColor, fogFactor);

  gl_FragColor = vec4(color, 1.0);
}
`;

/**
 * Creates a seamless, Moiré-free procedural GLSL coastal ocean shader material
 * driven directly by a LightingPreset (DRY sync with Scene.ts).
 */
export function createCoastalWaterMaterial(options: CoastalWaterOptions = {}): THREE.ShaderMaterial {
  const preset = options.preset ?? LIGHTING_PRESETS[DEFAULT_LIGHTING_PRESET_ID];
  const sunDir = new THREE.Vector3(...preset.sunOffset).normalize();

  return new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sunDir },
      uSunColor: { value: new THREE.Color(preset.water.sunColor) },
      uDeepColor: { value: new THREE.Color(preset.water.deepColor) },
      uShallowColor: { value: new THREE.Color(preset.water.shallowColor) },
      uSkyZenithColor: { value: new THREE.Color(preset.water.skyZenithColor) },
      uSkyHorizonColor: { value: new THREE.Color(preset.water.skyHorizonColor) },
      uFogColor: { value: new THREE.Color(preset.fogColor) },
      uFogDensity: { value: preset.fogDensity },
    },
    fog: false,
    toneMapped: true,
  });
}

/** Updates ocean Fresnel colors, sun direction, and horizon fog live when switching Lighting Presets. */
export function applyLightingPresetToWater(
  material: THREE.ShaderMaterial,
  preset: LightingPreset,
): void {
  const u = material.uniforms;
  (u.uSunDir.value as THREE.Vector3).set(...preset.sunOffset).normalize();
  (u.uSunColor.value as THREE.Color).setHex(preset.water.sunColor);
  (u.uDeepColor.value as THREE.Color).setHex(preset.water.deepColor);
  (u.uShallowColor.value as THREE.Color).setHex(preset.water.shallowColor);
  (u.uSkyZenithColor.value as THREE.Color).setHex(preset.water.skyZenithColor);
  (u.uSkyHorizonColor.value as THREE.Color).setHex(preset.water.skyHorizonColor);
  (u.uFogColor.value as THREE.Color).setHex(preset.fogColor);
  u.uFogDensity.value = preset.fogDensity;
}
