import * as THREE from 'three';

const MIN_SHADOW_ELEVATION_RAD = THREE.MathUtils.degToRad(16);
export const SUN_CORONA_DISTANCE = 4200;

/**
 * Post-tonemap Cinematic Color Grading Pass (1 lightweight full-screen pass, Zero GC):
 * - Filmic S-curve contrast (prevents washed-out grey midday or crushed shadows at sunset)
 * - Perceptual vibrance (boosts muted hues without clipping saturated paint/sky)
 * - Cool-shadow / warm-highlight split toning driven live by time-of-day
 * - Subtle optical edge vignette + anti-banding dither
 */
export const CinematicGradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uVignetteStrength: { value: 0.14 },
    uContrast: { value: 1.07 },
    uSaturation: { value: 1.06 },
    uVibrance: { value: 0.14 },
    uShadowTint: { value: new THREE.Vector3(-0.004, 0.002, 0.014) },
    uHighlightTint: { value: new THREE.Vector3(0.014, 0.008, -0.004) },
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
    uniform float uVibrance;
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;
    varying vec2 vUv;

    float ditherHash(vec2 p) {
      return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    }

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 col = texel.rgb;

      // Gentle filmic S-curve contrast with protected shadow toe (never crushes black at sunset)
      vec3 sCurve = col * col * (3.0 - 2.0 * col);
      col = mix(col, sCurve, clamp((uContrast - 1.0) * 1.85, 0.0, 0.34));
      col = (col - 0.5) * (1.0 + (uContrast - 1.0) * 0.55) + 0.5;
      col = max(col, vec3(0.0));

      // Split toning: cool atmospheric shadows + warm sunlit highlights (display-space sRGB luma after OutputPass)
      float luma = dot(col, vec3(0.299, 0.587, 0.114));
      float shadowMask = clamp(1.0 - smoothstep(0.04, 0.52, luma), 0.0, 1.0);
      float highlightMask = clamp(smoothstep(0.36, 0.90, luma), 0.0, 1.0);
      col += shadowMask * uShadowTint;
      col += highlightMask * uHighlightTint;

      // Perceptual vibrance + saturation (enriches foliage & sky without neon clipping)
      float maxC = max(col.r, max(col.g, col.b));
      float minC = min(col.r, min(col.g, col.b));
      float sat = maxC - minC;
      float vibFactor = 1.0 + uVibrance * (1.0 - sat);
      float postLuma = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(postLuma), col, uSaturation * vibFactor);

      // Subtle optical edge vignette
      vec2 centered = (vUv - 0.5) * vec2(1.16, 1.0);
      float distSq = dot(centered, centered);
      float vignette = 1.0 - smoothstep(0.20, 0.88, distSq) * uVignetteStrength;
      col *= vignette;

      // Subtle 8-bit anti-banding dither in sky gradients
      col += ditherHash(gl_FragCoord.xy) * (1.0 / 255.0);

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), texel.a);
    }
  `,
};

export interface SunCoronaRig {
  readonly mesh: THREE.Mesh;
  update: (
    sunDir: THREE.Vector3,
    sunColorHex: number,
    elevationDeg: number,
    twilightFactor: number,
    focusPos: THREE.Vector3,
  ) => void;
  dispose: () => void;
}

/**
 * Real HDR Sun Core + Soft Mie Atmospheric Corona Billboard (1 Draw Call, Zero GC):
 * - Positioned far along the exact `sunDirection` vector driving the sky and DirectionalLight.
 * - Radiates bright HDR core (> 2.8) so ONLY the sun core (and car headlights/taillights) triggers
 *   selective UnrealBloomPass, while vehicle paint stays crisp and fireball-free!
 * - Scales halo spread & warmth smoothly with sun elevation (crisp midday -> warm wide golden sunset).
 */
export function createSunCoronaRig(): SunCoronaRig {
  const geo = new THREE.PlaneGeometry(1, 1);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uSunColor: { value: new THREE.Color(0xfff5e4) },
      uLowSunFactor: { value: 0.0 },
      uVisibility: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uLowSunFactor;

      void main() {
        vUv = uv;
        // Expand angular corona radius smoothly near horizon (sunset/sunrise atmospheric glow)
        float size = mix(980.0, 1520.0, uLowSunFactor);
        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec4 centerW  = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec3 worldPos = centerW.xyz + camRight * position.x * size + camUp * position.y * size;
        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunColor;
      uniform float uLowSunFactor;
      uniform float uVisibility;
      varying vec2 vUv;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        // Crisp HDR solar photosphere core (drives selective HDR bloom cleanly!)
        float coreRadius = mix(0.068, 0.088, uLowSunFactor);
        float core = 1.0 - smoothstep(coreRadius * 0.55, coreRadius, r);

        // Tight bright inner corona + broad soft Mie atmospheric scattering halo
        float innerGlow = exp(-r * mix(9.2, 6.2, uLowSunFactor)) * mix(0.95, 1.25, uLowSunFactor);
        float outerMie  = pow(max(1e-4, 1.0 - r), mix(3.4, 2.35, uLowSunFactor)) * mix(0.24, 0.48, uLowSunFactor);

        vec3 coreTint = mix(vec3(1.0, 0.99, 0.96), vec3(1.0, 0.88, 0.72), uLowSunFactor);
        vec3 haloTint = mix(uSunColor, vec3(1.0, 0.56, 0.24), uLowSunFactor * 0.45);

        vec3 radiance = (coreTint * core * 3.15 + haloTint * (innerGlow + outerMie)) * uVisibility;
        float alpha = clamp((core + innerGlow * 0.65 + outerMie) * uVisibility, 0.0, 1.0);
        gl_FragColor = vec4(radiance, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'RealSunCoronaBillboard';
  mesh.frustumCulled = false;
  mesh.renderOrder = -2;

  const update = (
    sunDir: THREE.Vector3,
    sunColorHex: number,
    elevationDeg: number,
    twilightFactor: number,
    focusPos: THREE.Vector3,
  ): void => {
    const lowSun = THREE.MathUtils.clamp(1.0 - (elevationDeg - 7) / 28, 0, 1);
    const vis = THREE.MathUtils.clamp((1.0 - twilightFactor * 0.9) * THREE.MathUtils.smoothstep(elevationDeg, 2, 9), 0, 1);

    mesh.visible = vis > 0.015;
    if (!mesh.visible) return;

    mesh.position.set(
      focusPos.x + sunDir.x * SUN_CORONA_DISTANCE,
      focusPos.y + sunDir.y * SUN_CORONA_DISTANCE,
      focusPos.z + sunDir.z * SUN_CORONA_DISTANCE,
    );

    (mat.uniforms.uSunColor.value as THREE.Color).setHex(sunColorHex);
    mat.uniforms.uLowSunFactor.value = lowSun;
    mat.uniforms.uVisibility.value = vis;
  };

  return {
    mesh,
    update,
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}

/**
 * Clamps DirectionalLight shadow elevation to >= 16° while preserving exact compass azimuth.
 * Prevents low-angle Sunset/Twilight shadows from stretching 120m+ across dense forest canopies
 * and tanking iPad GPU fill-rate (`56 FPS -> 24 FPS` fix!). Zero GC allocation.
 */
export function clampShadowSunDirection(
  visualSunDir: Readonly<THREE.Vector3>,
  outShadowDir: THREE.Vector3,
): THREE.Vector3 {
  const minY = Math.sin(MIN_SHADOW_ELEVATION_RAD);
  if (visualSunDir.y >= minY) {
    return outShadowDir.copy(visualSunDir);
  }
  const horizLen = Math.hypot(visualSunDir.x, visualSunDir.z);
  const targetHoriz = Math.cos(MIN_SHADOW_ELEVATION_RAD);
  if (horizLen < 1e-4) {
    return outShadowDir.set(targetHoriz, minY, 0);
  }
  const scale = targetHoriz / horizLen;
  return outShadowDir.set(visualSunDir.x * scale, minY, visualSunDir.z * scale);
}
