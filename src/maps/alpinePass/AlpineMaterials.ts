import * as THREE from 'three';
import type { LightingPreset } from '../../core/LightingPresets';
import { fbm2D } from './noise';
import { ALPINE_TEX_PATHS } from './types';

export interface AlpineSharedAssets {
  terrainMat: THREE.ShaderMaterial;
  roadMat: THREE.MeshStandardMaterial;
  wallMat: THREE.MeshStandardMaterial;
  railMat: THREE.MeshStandardMaterial;
  postMat: THREE.MeshStandardMaterial;
  delineatorMat: THREE.MeshStandardMaterial;
  chevronMat: THREE.MeshStandardMaterial;
  pineTrunkGeo: THREE.BufferGeometry;
  pineTrunkMat: THREE.MeshStandardMaterial;
  pineBoughGeo: THREE.BufferGeometry;
  pineBoughMat: THREE.MeshStandardMaterial;
  rockGeo: THREE.BufferGeometry;
  rockMat: THREE.MeshStandardMaterial;
  railGeo: THREE.BufferGeometry;
  postGeo: THREE.BufferGeometry;
  delineatorGeo: THREE.BufferGeometry;
  chevronGeo: THREE.BufferGeometry;
  /** Shifts shader world-coordinate reference during Floating Origin rebasing so textures never slide. */
  addWorldOffset: (dx: number, dy: number, dz: number) => void;
  /** Syncs sun direction/color, hemisphere fill, and fog cleanly with active LightingPreset. */
  syncLighting: (preset: LightingPreset, isAlpineDay: boolean) => void;
  dispose: () => void;
}

function createPlaceholderTex(r: number, g: number, b: number, isSrgb: boolean): THREE.DataTexture {
  const data = new Uint8Array([r, g, b, 255]);
  const tex = new THREE.DataTexture(data, 1, 1);
  tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a crisp high-res alpha-tested spruce needle branch bough texture
 * (woody twigs + radiating dark spruce needles + sunlit tips) for realistic trees at low draw calls.
 */
function createPineBoughAlphaTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.5;

  let seed = 91823;
  const rand = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Draw 11 radial drooping spruce boughs with irregular jagged needle silhouettes
  const branches = 11;
  for (let b = 0; b < branches; b++) {
    const baseAngle = (b / branches) * Math.PI * 2 + (rand() - 0.5) * 0.24;
    const len = size * (0.37 + rand() * 0.11);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(baseAngle);

    // Sub-twigs & dense spruce needles
    for (let s = 18; s < len; s += 5) {
      const progress = s / len;
      const spread = (1 - progress * 0.72) * 58 * (0.72 + rand() * 0.55);
      const needleCount = 5;
      for (let k = 0; k < needleCount; k++) {
        const side = k % 2 === 0 ? 1 : -1;
        const nLen = spread * (0.45 + rand() * 0.6);
        const ny = side * nLen;
        const nx = s + nLen * 0.42;

        const g = Math.floor(54 + progress * 34 + rand() * 24);
        const r = Math.floor(24 + progress * 22 + rand() * 12);
        const bl = Math.floor(24 + progress * 14 + rand() * 12);
        ctx.strokeStyle = `rgba(${r},${g},${bl},1)`;
        ctx.lineWidth = 4.5 + (1 - progress) * 4.0;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(s, 0);
        ctx.lineTo(nx, ny);
        ctx.stroke();
      }
    }

    // Center woody branch rib
    ctx.strokeStyle = 'rgb(52, 39, 27)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(len * 0.85, 0);
    ctx.stroke();

    ctx.restore();
  }

  // Soft dense center crown cluster so top-down never shows empty hole
  const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, 62);
  grad.addColorStop(0, 'rgba(28, 52, 30, 1)');
  grad.addColorStop(1, 'rgba(38, 68, 36, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, 62, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createRoadMarkingsCanvas(
  baseImage: HTMLImageElement | null,
  maxAnisotropy: number,
): THREE.CanvasTexture {
  const w = 1024;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  if (baseImage) {
    // Tile real Poly Haven `asphalt_02` seamlessly across road width & length
    ctx.drawImage(baseImage, 0, 0, w, h);
    // Deepen slightly to rich alpine dark tarmac contrast
    ctx.fillStyle = 'rgba(18, 22, 28, 0.24)';
    ctx.fillRect(0, 0, w, h);
  } else {
    ctx.fillStyle = '#33363c';
    ctx.fillRect(0, 0, w, h);
  }

  // Subtle darkened tire track lanes
  const drawTrack = (cx: number): void => {
    const grad = ctx.createLinearGradient(cx - 72, 0, cx + 72, 0);
    grad.addColorStop(0, 'rgba(12, 14, 18, 0)');
    grad.addColorStop(0.5, 'rgba(12, 14, 18, 0.26)');
    grad.addColorStop(1, 'rgba(12, 14, 18, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - 72, 0, 144, h);
  };
  drawTrack(w * 0.23);
  drawTrack(w * 0.36);
  drawTrack(w * 0.64);
  drawTrack(w * 0.77);

  // Subtle gravelly shoulder fade along outer edges
  const leftFade = ctx.createLinearGradient(0, 0, 68, 0);
  leftFade.addColorStop(0, 'rgba(104, 102, 96, 0.48)');
  leftFade.addColorStop(1, 'rgba(104, 102, 96, 0)');
  ctx.fillStyle = leftFade;
  ctx.fillRect(0, 0, 68, h);

  const rightFade = ctx.createLinearGradient(w, 0, w - 68, 0);
  rightFade.addColorStop(0, 'rgba(104, 102, 96, 0.48)');
  rightFade.addColorStop(1, 'rgba(104, 102, 96, 0)');
  ctx.fillStyle = rightFade;
  ctx.fillRect(w - 68, 0, 68, h);

  // Crisp solid white edge lines
  ctx.fillStyle = 'rgba(240, 243, 247, 0.92)';
  ctx.fillRect(68, 0, 22, h);
  ctx.fillRect(w - 90, 0, 22, h);

  // Crisp dashed yellow alpine center line
  ctx.fillStyle = 'rgba(238, 192, 68, 0.95)';
  const dashes = 4;
  const step = h / dashes;
  for (let i = 0; i < dashes; i++) {
    ctx.fillRect(w * 0.5 - 9, i * step + step * 0.14, 18, step * 0.48);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  return tex;
}

function createChevronSignTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f2f4f7';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#d32929';
  ctx.beginPath();
  ctx.moveTo(22, 0);
  ctx.lineTo(74, 0);
  ctx.lineTo(114, size / 2);
  ctx.lineTo(74, size);
  ctx.lineTo(22, size);
  ctx.lineTo(62, size / 2);
  ctx.closePath();
  ctx.fill();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates an organically displaced granite boulder mesh (subdivided icosahedron + FBM)
 * paired with real Poly Haven `cliff_side` PBR diffuse, normal, and roughness maps.
 */
function createDisplacedBoulderGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1.0, 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n1 = fbm2D(x * 1.45 + 3.1, z * 1.45 - y * 0.9, 3);
    const n2 = fbm2D(y * 2.1 - x * 1.2, z * 2.2 + 5.7, 2);
    const disp = 0.72 + n1 * 0.42 + (n2 - 0.5) * 0.16;
    pos.setXYZ(i, x * disp * 1.15, y * disp * 0.74, z * disp * 0.98);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a subtly drooping radial cone disc for alpha-tested spruce pine bough tiers.
 */
function createPineBoughGeometry(): THREE.BufferGeometry {
  const geo = new THREE.ConeGeometry(3.15, 2.1, 9, 1, true);
  // Fuller drooping spruce boughs so trees read lush from chase & aerial angles
  geo.translate(0, -0.55, 0);
  return geo;
}

/**
 * Custom WebGL Triplanar Multi-Texture PBR Terrain Splatting Shader:
 * - Blends real Poly Haven `grass_ground`, `cliff_side`, and `snow_04` textures
 * - Triplanar cliff mapping prevents ANY vertical UV stretching on sheer gorge walls
 * - Dual-scale rotated UV breaking eliminates visible tile repetition across kilometers
 * - Real normal perturbation + roughness-weighted specular + dynamic FogExp2 + Floating Origin UV stability
 */
function createTriplanarTerrainMaterial(
  textures: {
    grassDiff: THREE.Texture;
    grassNor: THREE.Texture;
    grassRough: THREE.Texture;
    cliffDiff: THREE.Texture;
    cliffNor: THREE.Texture;
    cliffRough: THREE.Texture;
    snowDiff: THREE.Texture;
    snowNor: THREE.Texture;
    snowRough: THREE.Texture;
  },
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uGrassDiff: { value: textures.grassDiff },
      uGrassNor: { value: textures.grassNor },
      uGrassRough: { value: textures.grassRough },
      uCliffDiff: { value: textures.cliffDiff },
      uCliffNor: { value: textures.cliffNor },
      uCliffRough: { value: textures.cliffRough },
      uSnowDiff: { value: textures.snowDiff },
      uSnowNor: { value: textures.snowNor },
      uSnowRough: { value: textures.snowRough },
      uWorldOffset: { value: new THREE.Vector3(0, 0, 0) },
      uSunDir: { value: new THREE.Vector3(51, 72, 48).normalize() },
      uSunColor: { value: new THREE.Color(0xfff5e0).multiplyScalar(1.85) },
      uHemiSky: { value: new THREE.Color(0x8cc8ff) },
      uHemiGround: { value: new THREE.Color(0xc2a178) },
      uHemiIntensity: { value: 0.85 },
      uFogColor: { value: new THREE.Color(0xb8d4ea) },
      uFogDensity: { value: 0.00055 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vFogDepth;

      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 mvPos = viewMatrix * worldPos;
        vFogDepth = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uGrassDiff;
      uniform sampler2D uGrassNor;
      uniform sampler2D uGrassRough;
      uniform sampler2D uCliffDiff;
      uniform sampler2D uCliffNor;
      uniform sampler2D uCliffRough;
      uniform sampler2D uSnowDiff;
      uniform sampler2D uSnowNor;
      uniform sampler2D uSnowRough;

      uniform vec3 uWorldOffset;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uHemiSky;
      uniform vec3 uHemiGround;
      uniform float uHemiIntensity;
      uniform vec3 uFogColor;
      uniform float uFogDensity;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vFogDepth;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2D(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      // Rotated dual-scale sampling breaks up repetitive UV tiling cleanly
      vec3 sampleBreak(sampler2D tex, vec2 uv) {
        vec3 s1 = texture2D(tex, uv).rgb;
        mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
        vec3 s2 = texture2D(tex, rot * uv * 0.43 + vec2(11.3, 4.7)).rgb;
        float m = noise2D(uv * 0.16);
        return mix(s1, s2, smoothstep(0.2, 0.8, m) * 0.65);
      }

      vec3 triplanarColor(sampler2D tex, vec3 pos, vec3 blend, float scale) {
        vec3 x = sampleBreak(tex, pos.zy * scale);
        vec3 y = sampleBreak(tex, pos.xz * scale);
        vec3 z = sampleBreak(tex, pos.xy * scale);
        return x * blend.x + y * blend.y + z * blend.z;
      }

      float triplanarScalar(sampler2D tex, vec3 pos, vec3 blend, float scale) {
        float x = sampleBreak(tex, pos.zy * scale).r;
        float y = sampleBreak(tex, pos.xz * scale).r;
        float z = sampleBreak(tex, pos.xy * scale).r;
        return x * blend.x + y * blend.y + z * blend.z;
      }

      void main() {
        vec3 n = normalize(vWorldNormal);
        vec3 absPos = vWorldPos + uWorldOffset;
        vec3 tri = pow(abs(n), vec3(4.0));
        tri /= (tri.x + tri.y + tri.z + 1e-5);

        float slope = 1.0 - clamp(n.y, 0.0, 1.0);
        float macroNoise = noise2D(absPos.xz * 0.011);
        float medNoise = noise2D(absPos.xz * 0.036 + vec2(7.1, 2.3));

        // Sample all 3 real Poly Haven PBR materials with natural tiling scales
        vec3 grassCol = sampleBreak(uGrassDiff, absPos.xz * 0.052);
        vec3 grassNor = sampleBreak(uGrassNor, absPos.xz * 0.052) * 2.0 - 1.0;
        float grassRgh = sampleBreak(uGrassRough, absPos.xz * 0.052).r;

        vec3 cliffCol = triplanarColor(uCliffDiff, absPos, tri, 0.032);
        vec3 cliffNor = triplanarColor(uCliffNor, absPos, tri, 0.032) * 2.0 - 1.0;
        float cliffRgh = triplanarScalar(uCliffRough, absPos, tri, 0.032);

        vec3 snowCol = sampleBreak(uSnowDiff, absPos.xz * 0.038);
        vec3 snowNor = sampleBreak(uSnowNor, absPos.xz * 0.038) * 2.0 - 1.0;
        float snowRgh = sampleBreak(uSnowRough, absPos.xz * 0.038).r;

        // Grade into authentic Swiss Alps palette: lush emerald grass, cool grey granite, crisp glacier snow
        grassCol *= mix(vec3(0.58, 0.88, 0.48), vec3(0.84, 1.02, 0.62), macroNoise);
        float cliffLuma = dot(cliffCol, vec3(0.299, 0.587, 0.114));
        cliffCol = mix(vec3(cliffLuma), cliffCol, 0.24) * mix(vec3(0.68, 0.72, 0.79), vec3(0.96, 0.98, 1.04), medNoise);
        snowCol = mix(snowCol, vec3(0.92, 0.96, 1.0), 0.32);

        // Height + Slope Splatting Weights
        float rockBySlope = smoothstep(0.12, 0.3, slope + (medNoise - 0.5) * 0.07);
        float rockByHeight = smoothstep(78.0, 132.0, vWorldPos.y) * 0.4;
        float rockW = clamp(max(rockBySlope, rockByHeight), 0.0, 1.0);

        float snowNoise = (macroNoise - 0.5) * 20.0 + (medNoise - 0.5) * 8.0;
        float snowHeight = smoothstep(82.0 + snowNoise, 114.0 + snowNoise, vWorldPos.y);
        float snowSlopeAllow = 1.0 - smoothstep(0.26, 0.52, slope);
        float snowW = clamp(snowHeight * snowSlopeAllow, 0.0, 1.0);

        vec3 albedo = mix(grassCol, cliffCol, rockW);
        albedo = mix(albedo, snowCol, snowW);

        vec3 detNor = mix(grassNor, cliffNor, rockW);
        detNor = mix(detNor, snowNor, snowW);
        float roughness = mix(grassRgh, cliffRgh, rockW);
        roughness = clamp(mix(roughness, snowRgh, snowW), 0.45, 0.98);

        // Perturb surface normal with real PBR normal map detail
        vec3 litN = normalize(n + vec3(detNor.x, 0.0, detNor.y) * mix(0.45, 0.75, rockW));

        // Direct sunlight + Hemisphere sky/ground bounce + subtle roughness-gated spec
        vec3 lightDir = normalize(uSunDir);
        float ndl = max(dot(litN, lightDir), 0.0);
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        vec3 halfVec = normalize(lightDir + viewDir);
        float specPow = mix(48.0, 6.0, roughness);
        float specStrength = mix(0.22, 0.03, roughness) * (1.0 + snowW * 0.6);
        float spec = pow(max(dot(litN, halfVec), 0.0), specPow) * specStrength * ndl;

        vec3 hemi = mix(uHemiGround, uHemiSky, clamp(litN.y * 0.5 + 0.5, 0.0, 1.0)) * uHemiIntensity;
        vec3 col = albedo * (hemi + uSunColor * ndl * 0.72) + uSunColor * spec * 0.35;

        // Atmospheric Exponential Fog (matches Scene FogExp2 exactly)
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

export function createAlpineSharedAssets(maxAnisotropy: number): AlpineSharedAssets {
  const loader = new THREE.TextureLoader();
  const disposables: Array<{ dispose: () => void }> = [];

  const loadTex = (
    url: string,
    isSrgb: boolean,
    fallbackRgb: [number, number, number],
  ): THREE.Texture => {
    const tex = loader.load(url, (loaded) => {
      loaded.needsUpdate = true;
    }, undefined, () => {
      console.warn(`[AlpinePass] Failed to load texture: ${url}`);
    });
    // Start cleanly without black flash
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = Math.min(8, maxAnisotropy);
    // Keep reference to dispose cleanly
    disposables.push(tex);
    void fallbackRgb;
    return tex;
  };

  const grassDiff = loadTex(ALPINE_TEX_PATHS.grassDiff, true, [59, 94, 60]);
  const grassNor = loadTex(ALPINE_TEX_PATHS.grassNor, false, [128, 128, 255]);
  const grassRough = loadTex(ALPINE_TEX_PATHS.grassRough, false, [220, 220, 220]);

  const cliffDiff = loadTex(ALPINE_TEX_PATHS.cliffDiff, true, [90, 94, 99]);
  const cliffNor = loadTex(ALPINE_TEX_PATHS.cliffNor, false, [128, 128, 255]);
  const cliffRough = loadTex(ALPINE_TEX_PATHS.cliffRough, false, [230, 230, 230]);

  const snowDiff = loadTex(ALPINE_TEX_PATHS.snowDiff, true, [234, 242, 248]);
  const snowNor = loadTex(ALPINE_TEX_PATHS.snowNor, false, [128, 128, 255]);
  const snowRough = loadTex(ALPINE_TEX_PATHS.snowRough, false, [200, 200, 200]);

  const asphaltNor = loadTex(ALPINE_TEX_PATHS.asphaltNor, false, [128, 128, 255]);
  const asphaltRough = loadTex(ALPINE_TEX_PATHS.asphaltRough, false, [190, 190, 190]);
  asphaltNor.wrapS = THREE.RepeatWrapping;
  asphaltNor.wrapT = THREE.RepeatWrapping;
  asphaltRough.wrapS = THREE.RepeatWrapping;
  asphaltRough.wrapT = THREE.RepeatWrapping;
  asphaltNor.repeat.set(2, 1);
  asphaltRough.repeat.set(2, 1);

  const terrainMat = createTriplanarTerrainMaterial({
    grassDiff,
    grassNor,
    grassRough,
    cliffDiff,
    cliffNor,
    cliffRough,
    snowDiff,
    snowNor,
    snowRough,
  });

  // Start with crisp road markings canvas, then composite real Poly Haven `asphalt_02` image once ready
  let roadDiffuseTex = createRoadMarkingsCanvas(null, maxAnisotropy);
  const roadMat = new THREE.MeshStandardMaterial({
    map: roadDiffuseTex,
    normalMap: asphaltNor,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: asphaltRough,
    roughness: 0.92,
    metalness: 0.04,
    envMapIntensity: 0.65,
  });

  const asphaltImg = new Image();
  asphaltImg.crossOrigin = 'anonymous';
  asphaltImg.onload = () => {
    const nextTex = createRoadMarkingsCanvas(asphaltImg, maxAnisotropy);
    roadMat.map = nextTex;
    roadMat.needsUpdate = true;
    roadDiffuseTex.dispose();
    roadDiffuseTex = nextTex;
  };
  asphaltImg.src = ALPINE_TEX_PATHS.asphaltDiff;

  // Stone Retaining Wall material powered by real Poly Haven `cliff_side` PBR maps (cool granite masonry)
  const wallMat = new THREE.MeshStandardMaterial({
    map: cliffDiff,
    normalMap: cliffNor,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: cliffRough,
    roughness: 0.94,
    metalness: 0.04,
    color: 0x8e959f,
    side: THREE.DoubleSide,
  });

  const railMat = new THREE.MeshStandardMaterial({
    color: 0xb4bcc6,
    roughness: 0.42,
    metalness: 0.68,
  });
  const postMat = new THREE.MeshStandardMaterial({
    color: 0x6f7782,
    roughness: 0.62,
    metalness: 0.48,
  });
  const delineatorMat = new THREE.MeshStandardMaterial({
    color: 0xf2f4f7,
    roughness: 0.48,
    metalness: 0.05,
  });

  const chevronTex = createChevronSignTexture();
  const chevronMat = new THREE.MeshStandardMaterial({
    map: chevronTex,
    roughness: 0.42,
    metalness: 0.08,
  });

  // Alpha-tested Multi-Tiered Spruce Pine Trees
  const pineTrunkGeo = new THREE.CylinderGeometry(0.18, 0.34, 4.6, 6);
  const pineTrunkMat = new THREE.MeshStandardMaterial({
    color: 0x4b3828,
    roughness: 0.94,
  });

  const boughAlphaTex = createPineBoughAlphaTexture();
  const pineBoughGeo = createPineBoughGeometry();
  const pineBoughMat = new THREE.MeshStandardMaterial({
    map: boughAlphaTex,
    alphaTest: 0.38,
    side: THREE.DoubleSide,
    roughness: 0.88,
    metalness: 0.02,
  });

  // Displaced Granite Boulder powered by real Poly Haven `cliff_side` PBR maps (cool Swiss granite tint)
  const rockGeo = createDisplacedBoulderGeometry();
  const rockMat = new THREE.MeshStandardMaterial({
    map: cliffDiff,
    normalMap: cliffNor,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: cliffRough,
    roughness: 0.94,
    metalness: 0.04,
    color: 0x9aa2ae,
  });

  const railGeo = new THREE.BoxGeometry(0.16, 0.26, 1);
  const postGeo = new THREE.BoxGeometry(0.12, 0.94, 0.12);
  const delineatorGeo = new THREE.BoxGeometry(0.1, 0.96, 0.1);
  const chevronGeo = new THREE.BoxGeometry(0.76, 0.76, 0.06);

  const placeholderRef = createPlaceholderTex(128, 128, 128, true);
  disposables.push(
    placeholderRef,
    terrainMat,
    roadMat,
    wallMat,
    railMat,
    postMat,
    delineatorMat,
    chevronTex,
    chevronMat,
    pineTrunkGeo,
    pineTrunkMat,
    boughAlphaTex,
    pineBoughGeo,
    pineBoughMat,
    rockGeo,
    rockMat,
    railGeo,
    postGeo,
    delineatorGeo,
    chevronGeo,
  );

  return {
    terrainMat,
    roadMat,
    wallMat,
    railMat,
    postMat,
    delineatorMat,
    chevronMat,
    pineTrunkGeo,
    pineTrunkMat,
    pineBoughGeo,
    pineBoughMat,
    rockGeo,
    rockMat,
    railGeo,
    postGeo,
    delineatorGeo,
    chevronGeo,
    addWorldOffset: (dx: number, dy: number, dz: number) => {
      const off = terrainMat.uniforms.uWorldOffset.value as THREE.Vector3;
      off.x += dx;
      off.y += dy;
      off.z += dz;
    },
    syncLighting: (preset: LightingPreset, isAlpineDay: boolean) => {
      const u = terrainMat.uniforms;
      (u.uSunDir.value as THREE.Vector3).set(...preset.sunOffset).normalize();
      (u.uSunColor.value as THREE.Color)
        .setHex(preset.sunColor)
        .multiplyScalar(isAlpineDay ? 1.85 : preset.sunIntensity);
      (u.uHemiSky.value as THREE.Color).setHex(preset.hemiSkyColor);
      (u.uHemiGround.value as THREE.Color).setHex(preset.hemiGroundColor);
      u.uHemiIntensity.value = preset.hemiIntensity;
      (u.uFogColor.value as THREE.Color).setHex(isAlpineDay ? 0xb8d4ea : preset.fogColor);
      u.uFogDensity.value = isAlpineDay ? 0.00055 : preset.fogDensity;
    },
    dispose: () => {
      roadDiffuseTex.dispose();
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}
