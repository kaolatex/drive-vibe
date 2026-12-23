import * as THREE from 'three';
import { SUMMIT_TUNNEL_SPEC } from './AlpineValleyLayout';
import { fbm2D } from './noise';
import { ALPINE_TEX_PATHS, ALPINE_VALLEY_CONFIG } from './types';

export interface FoliageHeightRange {
  /** Lowest foliage vertex Y in local/baked model space (default: 0.69) */
  minY?: number;
  /** Highest crown tip vertex Y in local/baked model space (default: 12.2) */
  maxY?: number;
}

export interface AlpineMaterialBundle {
  terrainMat: THREE.MeshStandardMaterial;
  roadMat: THREE.MeshStandardMaterial;
  junctionApronMat: THREE.MeshStandardMaterial;
  pullOffGravelMat: THREE.MeshStandardMaterial;
  tunnelWallMat: THREE.MeshStandardMaterial;
  tunnelLightMat: THREE.MeshStandardMaterial;
  wallMat: THREE.MeshStandardMaterial;
  railMat: THREE.MeshStandardMaterial;
  postMat: THREE.MeshStandardMaterial;
  delineatorMat: THREE.MeshStandardMaterial;
  chevronMat: THREE.MeshStandardMaterial;
  pineTrunkGeo: THREE.BufferGeometry;
  pineTrunkMat: THREE.MeshStandardMaterial;
  pineFoliageGeo: THREE.BufferGeometry;
  pineFoliageMat: THREE.MeshStandardMaterial;
  grassTuftGeo: THREE.BufferGeometry;
  grassTuftMat: THREE.MeshStandardMaterial;
  wildflowerGeo: THREE.BufferGeometry;
  wildflowerMat: THREE.MeshStandardMaterial;
  rockGeo: THREE.BufferGeometry;
  rockMat: THREE.MeshStandardMaterial;
  chaletStoneMat: THREE.MeshStandardMaterial;
  chaletTimberMat: THREE.MeshStandardMaterial;
  chaletRoofMat: THREE.MeshStandardMaterial;
  chaletWindowMat: THREE.MeshStandardMaterial;
  fenceWoodMat: THREE.MeshStandardMaterial;
  waterNormalsTex: THREE.DataTexture;
  updateTime: (elapsedSec: number) => void;
  /** Zero-GC sync of active sun vector & color into foliage backlight rim & aerial perspective shaders. */
  syncSunLighting: (sunDir: THREE.Vector3, sunColorHex: number) => void;
  /** Attaches live sun-synced Vertical AO + Sun Rim/Backlight shader to any external `.glb` foliage material. */
  applyFoliageShader: (mat: THREE.MeshStandardMaterial, heightRange?: FoliageHeightRange) => void;
  dispose: () => void;
}

/**
 * Generates a tileable 256x256 multi-wave normal map DataTexture for `THREE.Water`
 * producing crisp glacial lake ripples without external network dependencies.
 */
function createSeamlessWaterNormalsTexture(): THREE.DataTexture {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  const tau = Math.PI * 2;

  const waveHeight = (u: number, v: number): number => {
    return (
      Math.sin(u * tau * 3 + v * tau * 2) * 0.30 +
      Math.cos(u * tau * 5 - v * tau * 4 + 1.1) * 0.22 +
      Math.sin(u * tau * 9 + v * tau * 7 + 2.4) * 0.14 +
      Math.cos(u * tau * 14 - v * tau * 11 + 0.7) * 0.08 +
      Math.sin(u * tau * 21 + v * tau * 17) * 0.05
    );
  };

  const eps = 1 / size;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const hL = waveHeight(u - eps, v);
      const hR = waveHeight(u + eps, v);
      const hD = waveHeight(u, v - eps);
      const hU = waveHeight(u, v + eps);

      const dx = (hL - hR) * 2.4;
      const dy = (hD - hU) * 2.4;
      const dz = 1.0;
      const len = Math.hypot(dx, dy, dz) || 1;

      const idx = (y * size + x) * 4;
      data[idx] = Math.round(((dx / len) * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round(((dz / len) * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * High-detail 512x512 Alpha-Cutout Norway Spruce Branch & Needle Texture:
 * Features feathery layered pine needles with open airy gaps for realistic alphaTest foliage.
 */
function createSpruceFoliageAlphaTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.5;
  let seed = 77321;
  const rand = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // 14 main radiating spruce boughs with sub-branchlets & individual needle clusters
  const boughs = 14;
  for (let b = 0; b < boughs; b++) {
    const angle = (b / boughs) * Math.PI * 2 + (rand() - 0.5) * 0.22;
    const maxR = size * (0.38 + rand() * 0.1);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);

    for (let r = 14; r < maxR; r += 4.2) {
      const t = r / maxR;
      const spread = (1 - t * 0.68) * 54 * (0.7 + rand() * 0.55);

      for (let side of [-1, 1] as const) {
        // Sub-twig shooting outward at ~38 degrees
        const subLen = spread * (0.55 + rand() * 0.55);
        const ex = r + subLen * 0.58;
        const ey = side * subLen;

        // Draw dense pine needle fan along sub-twig
        for (let n = 0; n < 5; n++) {
          const nf = n / 4;
          const sx = r + (ex - r) * nf;
          const sy = ey * nf;
          const nAng = side * (0.55 + rand() * 0.65);
          const nLen = (11 + (1 - t) * 10) * (0.75 + rand() * 0.5);

          const green = Math.floor(108 + t * 58 + rand() * 26);
          const red = Math.floor(54 + t * 44 + rand() * 16);
          const blue = Math.floor(38 + t * 22 + rand() * 14);
          ctx.strokeStyle = `rgba(${red},${green},${blue},1)`;
          ctx.lineWidth = 2.6 + (1 - t) * 1.6;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx + Math.cos(nAng) * nLen, sy + Math.sin(nAng) * nLen);
          ctx.stroke();
        }
      }
    }

    // Woody dark brown twig spine
    ctx.strokeStyle = 'rgb(62, 43, 28)';
    ctx.lineWidth = 3.6;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(maxR * 0.82, 0);
    ctx.stroke();
    ctx.restore();
  }

  // Dense core needle cluster around trunk attachment (sunlit alpine spruce tone)
  const core = ctx.createRadialGradient(cx, cy, 8, cx, cy, 68);
  core.addColorStop(0, 'rgba(48, 88, 38, 1)');
  core.addColorStop(0.75, 'rgba(64, 114, 46, 0.95)');
  core.addColorStop(1, 'rgba(72, 124, 50, 0)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(cx, cy, 68, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds a complete single-draw-call Norway Spruce Crown BufferGeometry:
 * Combines 12 closely overlapping drooping scalloped conical bough tiers + 2 crossed vertical
 * interior foliage branch cards so bare trunk poles NEVER peek through empty horizontal gaps!
 */
function createMergedSpruceFoliageGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const tiers = 12;
  const radialSegs = 8;

  for (let t = 0; t < tiers; t++) {
    const tf = t / (tiers - 1); // 0 bottom -> 1 top
    const yBase = 1.65 + tf * 8.9;
    const radius = 3.45 * Math.pow(1 - tf * 0.82, 0.92) + 0.34;
    const droop = 1.65 * (1 - tf * 0.42);
    const rotOffset = t * 0.97;

    const centerIdx = positions.length / 3;
    positions.push(0, yBase + droop * 0.62, 0);
    normals.push(0, 1, 0);
    uvs.push(0.5, 0.5);

    for (let s = 0; s <= radialSegs; s++) {
      const ang = (s / radialSegs) * Math.PI * 2 + rotOffset;
      const scallop = s % 2 === 0 ? 1.0 : 0.82;
      const r = radius * scallop;
      const vx = Math.cos(ang) * r;
      const vz = Math.sin(ang) * r;
      const vy = yBase - droop * scallop * 0.58;

      positions.push(vx, vy, vz);

      const nx = Math.cos(ang) * 0.64;
      const ny = 0.76;
      const nz = Math.sin(ang) * 0.64;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      normals.push(nx / nLen, ny / nLen, nz / nLen);

      uvs.push(0.5 + Math.cos(ang) * 0.48 * scallop, 0.5 + Math.sin(ang) * 0.48 * scallop);
    }

    for (let s = 0; s < radialSegs; s++) {
      indices.push(centerIdx, centerIdx + 1 + s + 1, centerIdx + 1 + s);
    }
  }

  // 2 crossed vertical tapered spruce core cards to completely hide interior trunk gaps from side views
  for (let c = 0; c < 2; c++) {
    const ang = (c * Math.PI) * 0.5 + 0.35;
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    const wBot = 2.15;
    const wTop = 0.42;
    const base = positions.length / 3;

    positions.push(-dx * wBot, 1.5, -dz * wBot);
    positions.push(dx * wBot, 1.5, dz * wBot);
    positions.push(dx * wTop, 10.6, dz * wTop);
    positions.push(-dx * wTop, 10.6, -dz * wTop);

    normals.push(-dx * 0.4, 0.91, -dz * 0.4);
    normals.push(dx * 0.4, 0.91, dz * 0.4);
    normals.push(dx * 0.3, 0.95, dz * 0.3);
    normals.push(-dx * 0.3, 0.95, -dz * 0.3);

    uvs.push(0.08, 0.15, 0.92, 0.15, 0.65, 0.88, 0.35, 0.88);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  // Pointed Swiss spruce leader crown tip
  const spireBaseY = 9.9;
  const spireTipY = 12.2;
  const spireR = 0.85;
  const tipIdx = positions.length / 3;
  positions.push(0, spireTipY, 0);
  normals.push(0, 1, 0);
  uvs.push(0.5, 0.5);

  for (let s = 0; s <= 6; s++) {
    const ang = (s / 6) * Math.PI * 2;
    positions.push(Math.cos(ang) * spireR, spireBaseY, Math.sin(ang) * spireR);
    normals.push(Math.cos(ang) * 0.55, 0.83, Math.sin(ang) * 0.55);
    uvs.push(0.5 + Math.cos(ang) * 0.42, 0.5 + Math.sin(ang) * 0.42);
  }
  for (let s = 0; s < 6; s++) {
    indices.push(tipIdx, tipIdx + 1 + s + 1, tipIdx + 1 + s);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * High-res 3D Grass Blade Tuft Alpha-Cutout Texture (lush yellow-green Swiss meadow blades).
 */
function createGrassBladeAlphaTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  let seed = 31415;
  const rand = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < 26; i++) {
    const bx = 20 + rand() * (w - 40);
    const lean = (rand() - 0.5) * 62;
    const bh = h * (0.48 + rand() * 0.46);
    const bw = 6 + rand() * 5.5;

    const grad = ctx.createLinearGradient(bx, h, bx + lean, h - bh);
    grad.addColorStop(0, 'rgb(52, 98, 28)');
    grad.addColorStop(0.55, 'rgb(104, 168, 48)');
    grad.addColorStop(1, 'rgb(156, 208, 72)');

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(bx - bw * 0.5, h);
    ctx.quadraticCurveTo(bx + lean * 0.35 - bw * 0.25, h - bh * 0.55, bx + lean, h - bh);
    ctx.quadraticCurveTo(bx + lean * 0.35 + bw * 0.35, h - bh * 0.55, bx + bw * 0.5, h);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Alpine Wildflower (White Swiss Daisies & Golden Buttercups) Alpha-Cutout Texture.
 */
function createWildflowerAlphaTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  let seed = 55109;
  const rand = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Thin green stems & leaves
  for (let i = 0; i < 16; i++) {
    const bx = 28 + rand() * (w - 56);
    const tx = bx + (rand() - 0.5) * 44;
    const ty = h - h * (0.45 + rand() * 0.38);
    ctx.strokeStyle = 'rgb(76, 138, 38)';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(bx, h);
    ctx.quadraticCurveTo((bx + tx) * 0.5, (h + ty) * 0.5, tx, ty);
    ctx.stroke();

    // Draw crisp white alpine daisy blossom or golden buttercup at stem tip
    if (i < 11) {
      const isDaisy = i % 3 !== 0;
      const petals = isDaisy ? 9 : 6;
      const pR = isDaisy ? 14 + rand() * 5 : 10 + rand() * 4;
      ctx.fillStyle = isDaisy ? 'rgb(248, 250, 252)' : 'rgb(248, 206, 46)';
      for (let p = 0; p < petals; p++) {
        const ang = (p / petals) * Math.PI * 2;
        ctx.beginPath();
        ctx.ellipse(
          tx + Math.cos(ang) * pR * 0.55,
          ty + Math.sin(ang) * pR * 0.55,
          pR * 0.52,
          pR * 0.28,
          ang,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
      ctx.fillStyle = isDaisy ? 'rgb(242, 188, 34)' : 'rgb(214, 132, 18)';
      ctx.beginPath();
      ctx.arc(tx, ty, pR * 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 3-card star-crossed grass/flower tuft geometry with upward normals (`0, 1, 0`)
 * so tufts blend seamlessly into the sunlit meadow with zero dark shading seams.
 */
function createCrossedTuftGeometry(width: number, height: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (let c = 0; c < 3; c++) {
    const ang = (c / 3) * Math.PI;
    const dx = Math.cos(ang) * width * 0.5;
    const dz = Math.sin(ang) * width * 0.5;
    const base = pos.length / 3;

    pos.push(-dx, -0.05, -dz);
    pos.push(dx, -0.05, dz);
    pos.push(dx, height, dz);
    pos.push(-dx, height, -dz);

    for (let k = 0; k < 4; k++) norm.push(0, 1, 0);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  return geo;
}

function attachWindSwayAndDistanceCull(
  mat: THREE.MeshStandardMaterial,
  timeUniform: { value: number },
  maxRadiusMeters = 74.0,
): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = timeUniform;
    shader.uniforms.uCullRadius = { value: maxRadiusMeters };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uWindTime;
        uniform float uCullRadius;
        `,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 instWorld = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
          float distToCam = distance( cameraPosition.xz, instWorld.xz );
          float fadeScale = 1.0 - smoothstep( uCullRadius * 0.76, uCullRadius, distToCam );
          if ( fadeScale <= 0.002 ) {
            transformed = vec3( 0.0 );
          } else {
            transformed *= fadeScale;
            float tipMask = clamp( uv.y, 0.0, 1.0 );
            float breeze = sin( uWindTime * 2.15 + instWorld.x * 0.24 + instWorld.z * 0.19 )
                         + 0.45 * cos( uWindTime * 3.4 - instWorld.z * 0.31 );
            float bend = breeze * 0.11 * tipMask * tipMask;
            transformed.x += bend;
            transformed.z += bend * 0.65;
          }
        #endif
        `,
      );
  };
  mat.customProgramCacheKey = () => 'alpine-wind-tuft-v1';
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
    ctx.drawImage(baseImage, 0, 0, w, h);
    ctx.fillStyle = 'rgba(20, 23, 28, 0.18)';
    ctx.fillRect(0, 0, w, h);
  } else {
    ctx.fillStyle = '#34383f';
    ctx.fillRect(0, 0, w, h);
  }

  // Subtle gravel blend along the 4% outer bevel skirts so asphalt melts into hillside grass/pebbles
  const leftSkirt = ctx.createLinearGradient(0, 0, 72, 0);
  leftSkirt.addColorStop(0, 'rgba(98, 102, 92, 0.85)');
  leftSkirt.addColorStop(1, 'rgba(98, 102, 92, 0)');
  ctx.fillStyle = leftSkirt;
  ctx.fillRect(0, 0, 72, h);

  const rightSkirt = ctx.createLinearGradient(w, 0, w - 72, 0);
  rightSkirt.addColorStop(0, 'rgba(98, 102, 92, 0.85)');
  rightSkirt.addColorStop(1, 'rgba(98, 102, 92, 0)');
  ctx.fillStyle = rightSkirt;
  ctx.fillRect(w - 72, 0, 72, h);

  // Subtle tire wear tracks
  for (const frac of [0.24, 0.36, 0.64, 0.76]) {
    const cx = w * frac;
    const tr = ctx.createLinearGradient(cx - 64, 0, cx + 64, 0);
    tr.addColorStop(0, 'rgba(12, 14, 18, 0)');
    tr.addColorStop(0.5, 'rgba(12, 14, 18, 0.22)');
    tr.addColorStop(1, 'rgba(12, 14, 18, 0)');
    ctx.fillStyle = tr;
    ctx.fillRect(cx - 64, 0, 128, h);
  }

  // Solid crisp Swiss white edge lines
  ctx.fillStyle = 'rgba(244, 247, 250, 0.94)';
  ctx.fillRect(78, 0, 20, h);
  ctx.fillRect(w - 98, 0, 20, h);

  // Dashed yellow alpine center divider
  ctx.fillStyle = 'rgba(242, 196, 64, 0.95)';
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

function createTimberPlankTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#4e311d';
  ctx.fillRect(0, 0, size, size);

  const planks = 10;
  const ph = size / planks;
  for (let i = 0; i < planks; i++) {
    const shade = (i % 3) * 7 - 7;
    ctx.fillStyle = `rgb(${82 + shade}, ${51 + shade}, ${31 + Math.floor(shade * 0.5)})`;
    ctx.fillRect(0, i * ph + 1, size, ph - 2);
    ctx.fillStyle = 'rgba(24, 14, 8, 0.55)';
    ctx.fillRect(0, i * ph, size, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createChaletWindowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Crisp alpine white timber window frame
  ctx.fillStyle = '#ece8e1';
  ctx.fillRect(0, 0, size, size);

  // Dark green traditional Swiss wooden shutters on left & right
  ctx.fillStyle = '#24462c';
  ctx.fillRect(2, 6, 22, size - 18);
  ctx.fillRect(size - 24, 6, 22, size - 18);

  // Warm sunlit cozy glass panes
  const glass = ctx.createLinearGradient(28, 10, size - 28, size - 22);
  glass.addColorStop(0, '#3a5874');
  glass.addColorStop(0.55, '#24384c');
  glass.addColorStop(1, '#5d4932');
  ctx.fillStyle = glass;
  ctx.fillRect(28, 10, size - 56, size - 28);

  // Mullion crossbars
  ctx.fillStyle = '#ece8e1';
  ctx.fillRect(size / 2 - 3, 10, 6, size - 28);
  ctx.fillRect(28, size / 2 - 4, size - 56, 5);

  // Red geranium flowerbox along windowsill (classic Lauterbrunnen chalet touch!)
  ctx.fillStyle = '#3b2415';
  ctx.fillRect(22, size - 18, size - 44, 14);
  ctx.fillStyle = '#2d5e24';
  ctx.fillRect(24, size - 23, size - 48, 8);
  ctx.fillStyle = '#d92b2b';
  for (const fx of [32, 48, 64, 80, 94]) {
    ctx.beginPath();
    ctx.arc(fx, size - 22, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createChevronSignTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f4f6f9';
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

function createDisplacedGraniteBoulderGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1.0, 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n1 = fbm2D(x * 1.5 + 3.1, z * 1.5 - y * 0.9, 3);
    const n2 = fbm2D(y * 2.2 - x * 1.3, z * 2.1 + 5.7, 2);
    const disp = 0.7 + n1 * 0.44 + (n2 - 0.5) * 0.18;
    pos.setXYZ(i, x * disp * 1.16, y * disp * 0.76, z * disp * 0.98);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds `MeshStandardMaterial` enhanced via `onBeforeCompile` with:
 * - Triplanar 2K Cliff projection (zero UV stretching on vertical Lauterbrunnen granite walls)
 * - Dual-scale Anti-Tiling UV blending (near + rotated far noise blend)
 * - Strong 2.2x fractured rock normal mapping on steep cliffs (> 28 degrees)
 * - 4-Layer Physical Biome Splatting (Sunlit Meadow Grass, >28° Granite Cliff, >260m High-Contrast Snow, Wet Pebble Shore)
 * - Preserves full Three.js 4096x4096 PCFSoftShadowMap, PBR IBL, ACES tonemapping & FogExp2!
 */
function createOnBeforeCompileTerrainMaterial(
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
    pebbleDiff: THREE.Texture;
    pebbleNor: THREE.Texture;
    pebbleRough: THREE.Texture;
  },
  sunUniforms: {
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
  },
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.90,
    metalness: 0.01,
    envMapIntensity: 0.36,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uGrassDiff = { value: textures.grassDiff };
    shader.uniforms.uGrassNor = { value: textures.grassNor };
    shader.uniforms.uGrassRough = { value: textures.grassRough };
    shader.uniforms.uCliffDiff = { value: textures.cliffDiff };
    shader.uniforms.uCliffNor = { value: textures.cliffNor };
    shader.uniforms.uCliffRough = { value: textures.cliffRough };
    shader.uniforms.uSnowDiff = { value: textures.snowDiff };
    shader.uniforms.uSnowNor = { value: textures.snowNor };
    shader.uniforms.uSnowRough = { value: textures.snowRough };
    shader.uniforms.uPebbleDiff = { value: textures.pebbleDiff };
    shader.uniforms.uPebbleNor = { value: textures.pebbleNor };
    shader.uniforms.uPebbleRough = { value: textures.pebbleRough };
    shader.uniforms.uWaterLevel = { value: ALPINE_VALLEY_CONFIG.waterLevel };
    shader.uniforms.uSunDir = sunUniforms.uSunDir;
    shader.uniforms.uSunColor = sunUniforms.uSunColor;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec3 vAlpineWorldPos;
        varying vec3 vAlpineWorldNormal;
        `,
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `
        #include <worldpos_vertex>
        vAlpineWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
        vAlpineWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );
        `,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform sampler2D uGrassDiff;
        uniform sampler2D uGrassNor;
        uniform sampler2D uGrassRough;
        uniform sampler2D uCliffDiff;
        uniform sampler2D uCliffNor;
        uniform sampler2D uCliffRough;
        uniform sampler2D uSnowDiff;
        uniform sampler2D uSnowNor;
        uniform sampler2D uSnowRough;
        uniform sampler2D uPebbleDiff;
        uniform sampler2D uPebbleNor;
        uniform sampler2D uPebbleRough;
        uniform float uWaterLevel;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;

        varying vec3 vAlpineWorldPos;
        varying vec3 vAlpineWorldNormal;

        float alpineHash(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float alpineNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(alpineHash(i), alpineHash(i + vec2(1.0, 0.0)), f.x),
            mix(alpineHash(i + vec2(0.0, 1.0)), alpineHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        // High-frequency 3-octave FBM in fragment shader to break up mesh facets & carve alpine rock gullies
        float alpineFragFbm(vec2 p) {
          float s = 0.0;
          float a = 0.5;
          mat2 r = mat2(0.80, -0.60, 0.60, 0.80);
          for (int i = 0; i < 3; i++) {
            s += a * alpineNoise(p);
            p = r * p * 2.13 + vec2(7.3, 4.1);
            a *= 0.5;
          }
          return s;
        }

        // Analytical finite-difference micro-relief normal perturbation to mask distant mountain grid ripples
        vec3 alpineDetailNormal(vec3 wp, vec3 wn, float freq, float amp) {
          vec2 p = wp.xz * freq + vec2(wp.y * freq * 0.65, -wp.y * freq * 0.45);
          float e = 0.35;
          float h0 = alpineFragFbm(p);
          float hx = alpineFragFbm(p + vec2(e, 0.0));
          float hz = alpineFragFbm(p + vec2(0.0, e));
          vec3 g = vec3(h0 - hx, 0.0, h0 - hz) * (amp / e);
          return g - wn * dot(g, wn);
        }

        // Dual-Scale UV Blending (near detail + rotated macro scale) eliminates tiling repetition
        vec3 sampleDualScale(sampler2D tex, vec2 uv, float macroRatio) {
          vec3 nearS = texture2D(tex, uv).rgb;
          mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
          vec3 farS = texture2D(tex, rot * uv * macroRatio + vec2(17.3, 9.1)).rgb;
          float n = alpineNoise(uv * 0.14);
          return mix(nearS, farS, smoothstep(0.22, 0.78, n) * 0.62);
        }

        // Counter-rotates macro tangent-space normal XY so rotated dual-scale normals point accurately
        vec2 sampleDualScaleNormalXY(sampler2D tex, vec2 uv, float macroRatio) {
          vec2 nearN = texture2D(tex, uv).xy * 2.0 - 1.0;
          mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
          mat2 invRot = mat2(0.80, 0.60, -0.60, 0.80);
          vec2 farN = invRot * (texture2D(tex, rot * uv * macroRatio + vec2(17.3, 9.1)).xy * 2.0 - 1.0);
          float n = alpineNoise(uv * 0.14);
          return mix(nearN, farN, smoothstep(0.22, 0.78, n) * 0.62);
        }

        vec3 sampleTriplanar(sampler2D tex, vec3 wp, vec3 triW, float scale) {
          vec3 sx = sampleDualScale(tex, wp.zy * scale, 0.31);
          vec3 sy = sampleDualScale(tex, wp.xz * scale, 0.31);
          vec3 sz = sampleDualScale(tex, wp.xy * scale, 0.31);
          return sx * triW.x + sy * triW.y + sz * triW.z;
        }

        // Unpacks Triplanar tangent normal maps into a crisp world-space normal perturbation
        vec3 sampleTriplanarWorldNormal(sampler2D norTex, vec3 wp, vec3 wn, vec3 triW, float scale, float strength) {
          vec2 tX = sampleDualScaleNormalXY(norTex, wp.zy * scale, 0.31) * strength;
          vec2 tY = sampleDualScaleNormalXY(norTex, wp.xz * scale, 0.31) * strength;
          vec2 tZ = sampleDualScaleNormalXY(norTex, wp.xy * scale, 0.31) * strength;

          vec3 nX = vec3(0.0, tX.y, tX.x);
          vec3 nY = vec3(tY.x, 0.0, tY.y);
          vec3 nZ = vec3(tZ.x, tZ.y, 0.0);
          return (nX * triW.x + nY * triW.y + nZ * triW.z) - wn * dot(nX * triW.x + nY * triW.y + nZ * triW.z, wn);
        }
        `,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        vec3 wn = normalize(vAlpineWorldNormal);
        vec3 wp = vAlpineWorldPos;

        // Pixel-perfect Horseshoe Tunnel Bore & Portal Approach Cutout (185m Summit Tunnel at z = -850, x in [-93, +92]):
        // Clips overhanging cliff triangles inside the concrete archway & 11.5m portal approach cell while keeping roadbed & 260m peak solid!
        if (wp.x > ${(SUMMIT_TUNNEL_SPEC.xMin - 11.5).toFixed(1)} && wp.x < ${(SUMMIT_TUNNEL_SPEC.xMax + 11.5).toFixed(1)}) {
          float tunDz = abs(wp.z - (${SUMMIT_TUNNEL_SPEC.zCenter.toFixed(1)}));
          if (tunDz < ${(SUMMIT_TUNNEL_SPEC.halfWidth - 0.12).toFixed(2)}) {
            float tunU = clamp((wp.x - (${SUMMIT_TUNNEL_SPEC.xMin.toFixed(1)})) / ${SUMMIT_TUNNEL_SPEC.lengthMeters.toFixed(1)}, 0.0, 1.0);
            float tunFloorY = mix(${SUMMIT_TUNNEL_SPEC.westPortalY.toFixed(2)}, ${SUMMIT_TUNNEL_SPEC.eastPortalY.toFixed(2)}, tunU);
            float springY = tunFloorY + 3.4;
            bool inLower = wp.y > tunFloorY + 0.05 && wp.y <= springY;
            float archDy = max(0.0, wp.y - springY);
            bool inArch = wp.y > springY && (tunDz * tunDz + archDy * archDy) < ${(Math.pow(SUMMIT_TUNNEL_SPEC.halfWidth - 0.12, 2)).toFixed(2)};
            if (inLower || inArch) {
              discard;
            }
          }
        }

        vec3 triW = pow(max(abs(wn), vec3(1e-4)), vec3(4.2));
        triW /= (triW.x + triW.y + triW.z + 1e-5);

        float macroVar = alpineFragFbm(wp.xz * 0.0038);
        float patchVar = alpineFragFbm(wp.xz * 0.018 + vec2(5.7, -3.4));
        float fineVar  = alpineNoise(wp.xz * 0.095 - vec2(2.1, 8.9));
        float soilPatch = smoothstep(0.55, 0.78, alpineFragFbm(wp.xz * 0.0092 + vec2(-11.4, 8.2)));
        float rockGully = abs(alpineFragFbm(wp.xz * 0.024 + wp.y * 0.014) * 2.0 - 1.0);
        float ridgeBreak = alpineFragFbm(wp.xz * 0.015 + vec2(wp.y * 0.011, -wp.y * 0.008));

        // 1. Natural Deep Swiss Alpine Meadow Grass (matched to 3D grass tufts — zero flat mint pastel!)
        vec3 grassRaw = sampleDualScale(uGrassDiff, wp.xz * 0.125, 0.28);
        // Enhance organic leafy_grass contrast so real blades & humus show clearly without grey washout
        vec3 grassContrast = clamp((grassRaw - 0.08) * 1.75 + 0.10, 0.02, 1.0);
        float grassLuma = dot(grassContrast, vec3(0.299, 0.587, 0.114));

        vec3 meadowDeep  = vec3(0.036, 0.104, 0.014); // Deep shaded alpine turf matching 3D grass base
        vec3 meadowSunny = vec3(0.096, 0.194, 0.024); // Natural sunlit olive-green Swiss pasture
        vec3 meadowEarth = vec3(0.094, 0.064, 0.032); // Warm brown alpine soil/moss patches
        vec3 grassTint = mix(meadowDeep, meadowSunny, smoothstep(0.22, 0.78, macroVar * 0.62 + patchVar * 0.38));
        grassTint = mix(grassTint, meadowEarth, soilPatch * 0.44);
        // Modulate natural green tint directly by leafy_grass texture contrast so real grass grain pops!
        vec3 grassAlbedo = grassTint * (0.44 + grassLuma * 1.38) + grassContrast * vec3(0.035, 0.055, 0.018);
        float grassRough = clamp(sampleDualScale(uGrassRough, wp.xz * 0.125, 0.28).r * 1.12, 0.84, 0.99);
        vec2 gNor2 = sampleDualScaleNormalXY(uGrassNor, wp.xz * 0.125, 0.28) * 1.85;
        vec3 grassPerturb = vec3(gNor2.x, 0.0, gNor2.y) + alpineDetailNormal(wp, wn, 0.048, 0.18);

        // 2. High-Contrast Steep Fractured Swiss Granite Cliff Rock (starts at 20°-22° slope, strong 2.5x NormalMap!)
        vec3 cliffTex = sampleTriplanar(uCliffDiff, wp, triW, 0.032);
        float cliffLuma = dot(cliffTex, vec3(0.299, 0.587, 0.114));
        float cliffContrast = clamp((cliffLuma - 0.18) * 1.75 + 0.20, 0.0, 1.0);
        vec3 graniteDark  = vec3(0.042, 0.050, 0.064);
        vec3 graniteLight = vec3(0.215, 0.238, 0.268);
        vec3 cliffAlbedo = mix(graniteDark, graniteLight, clamp(cliffContrast + (patchVar - 0.5) * 0.30 - (1.0 - rockGully) * 0.22, 0.0, 1.0));
        float cliffRough = clamp(sampleTriplanar(uCliffRough, wp, triW, 0.032).r, 0.66, 0.98);
        vec3 cliffPerturb = sampleTriplanarWorldNormal(uCliffNor, wp, wn, triW, 0.034, 2.55)
                          + alpineDetailNormal(wp, wn, 0.018, 0.62)
                          + alpineDetailNormal(wp, wn, 0.068, 0.38);

        // 3. Crisp High-Contrast Alpine Glacier Snow (dual-freq detail normal completely masks distant mesh grid ripples!)
        vec3 snowTex = sampleDualScale(uSnowDiff, wp.xz * 0.048, 0.31);
        vec3 snowAlbedo = mix(snowTex, vec3(0.84, 0.90, 0.97), 0.38) * (0.88 + patchVar * 0.16);
        float snowRough = clamp(sampleDualScale(uSnowRough, wp.xz * 0.048, 0.31).r * 0.90, 0.52, 0.86);
        vec2 sNor2 = sampleDualScaleNormalXY(uSnowNor, wp.xz * 0.048, 0.31) * 1.35;
        vec3 snowPerturb = vec3(sNor2.x, 0.0, sNor2.y)
                         + alpineDetailNormal(wp, wn, 0.017, 0.68)
                         + alpineDetailNormal(wp, wn, 0.065, 0.34);

        // 4. Wet Glacial Pebble Shoreline around Turquoise Lake & Valley River
        vec3 pebTex = sampleDualScale(uPebbleDiff, wp.xz * 0.14, 0.36);
        float wetMask = 1.0 - smoothstep(uWaterLevel - 0.2, uWaterLevel + 1.35, wp.y);
        vec3 pebAlbedo = pebTex * mix(vec3(0.76, 0.78, 0.80), vec3(0.32, 0.38, 0.42), wetMask);
        float pebRough = mix(0.86, 0.30, wetMask);
        vec2 pNor2 = sampleDualScaleNormalXY(uPebbleNor, wp.xz * 0.14, 0.36) * 1.45;
        vec3 pebPerturb = vec3(pNor2.x, 0.0, pNor2.y);

        // --- Compute 4-Layer Splat Weights ---
        // Break up triangle-grid normal continuity with multi-scale FBM so rock/snow boundaries look jagged & natural
        float wnYBroken = wn.y + (ridgeBreak - 0.5) * 0.15 + (patchVar - 0.5) * 0.075 + (fineVar - 0.5) * 0.035;
        // Lowered cliff threshold: expose dark fractured granite starting at 20°-22° slope (cos(21°) = 0.9336)
        float cliffSlopeW = 1.0 - smoothstep(0.840, 0.936, wnYBroken);
        // Barren high alpine rock zone above tree-line (> 155m)
        float barrenRockW = smoothstep(150.0 + (macroVar - 0.5) * 34.0, 208.0, wp.y) * 0.90;
        float cliffW = clamp(max(cliffSlopeW, barrenRockW), 0.0, 1.0);

        // Lakeshore & riverbank pebble beach band (only on gentle banks near waterLevel)
        float shoreBand = (1.0 - smoothstep(uWaterLevel + 0.6, uWaterLevel + 3.2 + patchVar * 1.2, wp.y))
                        * smoothstep(0.78, 0.92, wn.y);

        // High-contrast snow > 205m sliced by dark granite rock ribs & ridged gullies (eliminates smooth white ripples!)
        float snowElev = wp.y + (macroVar - 0.5) * 44.0 + (ridgeBreak - 0.5) * 34.0;
        float snowHeightW = smoothstep(192.0, 224.0, snowElev);
        // Keep steep rock faces & fractured gullies dark exposed granite contrasting crisply against snow!
        float snowLedgeMask = smoothstep(0.72, 0.85, wnYBroken - (1.0 - rockGully) * 0.16);
        float highGlacierBoost = smoothstep(355.0, 510.0, snowElev) * smoothstep(0.58, 0.75, wnYBroken - (1.0 - rockGully) * 0.14);
        float snowW = clamp(max(snowHeightW * snowLedgeMask, highGlacierBoost), 0.0, 1.0);

        vec3 finalAlbedo = mix(grassAlbedo, pebAlbedo, shoreBand);
        float finalRough = mix(grassRough, pebRough, shoreBand);
        vec3 finalPerturb = mix(grassPerturb, pebPerturb, shoreBand);

        finalAlbedo = mix(finalAlbedo, cliffAlbedo, cliffW);
        finalRough = mix(finalRough, cliffRough, cliffW);
        finalPerturb = mix(finalPerturb, cliffPerturb, cliffW);

        finalAlbedo = mix(finalAlbedo, snowAlbedo, snowW);
        float alpineRoughness = mix(finalRough, snowRough, snowW);
        vec3 alpineWorldNormalPerturb = mix(finalPerturb, snowPerturb, snowW);

        diffuseColor.rgb *= finalAlbedo;
        `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        float roughnessFactor = clamp( alpineRoughness, 0.24, 0.98 );
        `,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        #include <normal_fragment_maps>
        vec3 alpineViewPerturb = ( viewMatrix * vec4( alpineWorldNormalPerturb, 0.0 ) ).xyz;
        normal = normalize( normal + alpineViewPerturb );
        `,
      )
      .replace(
        '#include <fog_fragment>',
        /* glsl */ `
        #if defined( USE_FOG ) && defined( FOG_EXP2 )
          vec3 camToFrag = normalize( vAlpineWorldPos - cameraPosition );
          float sunAlign = max( dot( camToFrag, normalize( uSunDir ) ), 0.0 );
          float lowSunFog = 1.0 - clamp( uSunDir.y * 2.2, 0.0, 1.0 );
          // Directional Aerial Perspective: warm golden in-scattering toward sun, crisp cool blue away from sun
          vec3 aerialWarm = mix( fogColor, uSunColor, 0.34 + lowSunFog * 0.36 );
          vec3 aerialCool = fogColor * vec3( 0.88, 0.95, 1.08 );
          vec3 dirFogColor = mix( aerialCool, aerialWarm, pow( max( sunAlign, 1e-4 ), 2.2 ) );
          float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
          gl_FragColor.rgb = mix( gl_FragColor.rgb, dirFogColor, clamp( fogFactor, 0.0, 1.0 ) );
        #elif defined( USE_FOG )
          #include <fog_fragment>
        #endif
        `,
      );
  };

  mat.customProgramCacheKey = () => 'alpine-valley-triplanar-4layer-v5-aerial';
  return mat;
}

/**
 * Enhances instanced Norway Spruce foliage with lightweight non-Roblox volume:
 * 1. Vertical Ambient Occlusion (darker shaded interior/lower boughs -> sunlit upper crown)
 * 2. Subtle Sun Rim / Backlight translucency when viewing foliage toward low morning/sunset sun
 */
export function attachFoliageAoAndRimShader(
  mat: THREE.MeshStandardMaterial,
  sunUniforms: {
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
  },
  heightRange: FoliageHeightRange = {},
): void {
  const minY = heightRange.minY ?? 0.69;
  const maxY = heightRange.maxY ?? 12.2;
  const invSpan = 1.0 / Math.max(maxY - minY, 0.25);

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = sunUniforms.uSunDir;
    shader.uniforms.uSunColor = sunUniforms.uSunColor;
    shader.uniforms.uFoliageMinY = { value: minY };
    shader.uniforms.uFoliageInvSpan = { value: invSpan };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uFoliageMinY;
        uniform float uFoliageInvSpan;
        varying float vFoliageHeight;
        varying vec3 vFoliageWorldPos;
        `,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        vFoliageHeight = clamp( ( position.y - uFoliageMinY ) * uFoliageInvSpan, 0.0, 1.0 );
        `,
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `
        #include <worldpos_vertex>
        #ifdef USE_INSTANCING
          vFoliageWorldPos = ( modelMatrix * instanceMatrix * vec4( transformed, 1.0 ) ).xyz;
        #else
          vFoliageWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
        #endif
        `,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        varying float vFoliageHeight;
        varying vec3 vFoliageWorldPos;
        `,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        #include <color_fragment>
        // Vertical Ambient Occlusion: shaded lower boughs (0.56) -> bright sunlit crown tip (1.12)
        float vertAo = mix( 0.56, 1.12, smoothstep( 0.0, 0.88, vFoliageHeight ) );
        diffuseColor.rgb *= vertAo;
        `,
      )
      .replace(
        '#include <fog_fragment>',
        /* glsl */ `
        // Subtle warm backlit foliage translucency in linear space BEFORE fog attenuation
        vec3 toCam = normalize( cameraPosition - vFoliageWorldPos );
        float backLight = pow( max( dot( -toCam, normalize( uSunDir ) ), 1e-4 ), 3.2 );
        float lowSunBoost = 0.55 + ( 1.0 - clamp( uSunDir.y * 2.1, 0.0, 1.0 ) ) * 0.95;
        vec3 rimGlow = uSunColor * vec3( 0.72, 0.88, 0.36 ) * backLight * vFoliageHeight * 0.24 * lowSunBoost;
        gl_FragColor.rgb += rimGlow;
        #include <fog_fragment>
        `,
      );
  };
  mat.customProgramCacheKey = () => 'alpine-spruce-ao-rim-v2';
}

export function createAlpineMaterialBundle(maxAnisotropy: number): AlpineMaterialBundle {
  const loader = new THREE.TextureLoader();
  const disposables: Array<{ dispose: () => void }> = [];
  const timeUniform = { value: 0 };
  const sunUniforms = {
    uSunDir: { value: new THREE.Vector3(0.6, 0.64, 0.47).normalize() },
    uSunColor: { value: new THREE.Color(0xfff5e4) },
  };

  const load2KTiling = (url: string, isSrgb: boolean): THREE.Texture => {
    const tex = loader.load(
      url,
      (loaded) => {
        loaded.needsUpdate = true;
      },
      undefined,
      () => {
        console.warn(`[AlpinePass] Failed to load 2K texture: ${url}`);
      },
    );
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = Math.min(8, maxAnisotropy);
    disposables.push(tex);
    return tex;
  };

  const grassDiff = load2KTiling(ALPINE_TEX_PATHS.grassDiff, true);
  const grassNor = load2KTiling(ALPINE_TEX_PATHS.grassNor, false);
  const grassRough = load2KTiling(ALPINE_TEX_PATHS.grassRough, false);

  const cliffDiff = load2KTiling(ALPINE_TEX_PATHS.cliffDiff, true);
  const cliffNor = load2KTiling(ALPINE_TEX_PATHS.cliffNor, false);
  const cliffRough = load2KTiling(ALPINE_TEX_PATHS.cliffRough, false);

  const snowDiff = load2KTiling(ALPINE_TEX_PATHS.snowDiff, true);
  const snowNor = load2KTiling(ALPINE_TEX_PATHS.snowNor, false);
  const snowRough = load2KTiling(ALPINE_TEX_PATHS.snowRough, false);

  const pebbleDiff = load2KTiling(ALPINE_TEX_PATHS.pebbleDiff, true);
  const pebbleNor = load2KTiling(ALPINE_TEX_PATHS.pebbleNor, false);
  const pebbleRough = load2KTiling(ALPINE_TEX_PATHS.pebbleRough, false);

  const asphaltNor = load2KTiling(ALPINE_TEX_PATHS.asphaltNor, false);
  const asphaltRough = load2KTiling(ALPINE_TEX_PATHS.asphaltRough, false);
  asphaltNor.repeat.set(2, 1);
  asphaltRough.repeat.set(2, 1);

  const terrainMat = createOnBeforeCompileTerrainMaterial(
    {
      grassDiff,
      grassNor,
      grassRough,
      cliffDiff,
      cliffNor,
      cliffRough,
      snowDiff,
      snowNor,
      snowRough,
      pebbleDiff,
      pebbleNor,
      pebbleRough,
    },
    sunUniforms,
  );

  // 2K Asphalt Road Material + Unmarked Flared Junction Apron Material (polygonOffset eliminates Z-fighting!)
  const createUnmarkedAsphaltCanvas = (
    baseImage: HTMLImageElement | null,
    aniso: number,
  ): THREE.CanvasTexture => {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    if (baseImage) {
      ctx.drawImage(baseImage, 0, 0, 512, 512);
      ctx.fillStyle = 'rgba(20, 23, 28, 0.18)';
      ctx.fillRect(0, 0, 512, 512);
    } else {
      ctx.fillStyle = '#34383f';
      ctx.fillRect(0, 0, 512, 512);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, aniso);
    return tex;
  };

  let roadDiffuseTex = createRoadMarkingsCanvas(null, maxAnisotropy);
  let apronDiffuseTex = createUnmarkedAsphaltCanvas(null, maxAnisotropy);

  // Tactile 2K Asphalt with realistic grazing Road Specular Sheen at low sun angles!
  const roadMat = new THREE.MeshStandardMaterial({
    map: roadDiffuseTex,
    normalMap: asphaltNor,
    normalScale: new THREE.Vector2(1.38, 1.38),
    roughnessMap: asphaltRough,
    roughness: 0.66,
    metalness: 0.09,
    envMapIntensity: 0.86,
  });

  const junctionApronMat = new THREE.MeshStandardMaterial({
    map: apronDiffuseTex,
    normalMap: asphaltNor,
    normalScale: new THREE.Vector2(1.34, 1.34),
    roughnessMap: asphaltRough,
    roughness: 0.68,
    metalness: 0.09,
    envMapIntensity: 0.82,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 2,
  });

  let disposed = false;
  const asphaltImg = new Image();
  asphaltImg.crossOrigin = 'anonymous';
  asphaltImg.onload = () => {
    if (disposed) return;
    const nextTex = createRoadMarkingsCanvas(asphaltImg, maxAnisotropy);
    roadMat.map = nextTex;
    roadMat.needsUpdate = true;
    roadDiffuseTex.dispose();
    roadDiffuseTex = nextTex;

    const nextApron = createUnmarkedAsphaltCanvas(asphaltImg, maxAnisotropy);
    junctionApronMat.map = nextApron;
    junctionApronMat.needsUpdate = true;
    apronDiffuseTex.dispose();
    apronDiffuseTex = nextApron;
  };
  asphaltImg.src = ALPINE_TEX_PATHS.asphaltDiff;

  // Scenic Gravel Overlook Pull-off Pad Material (2K Poly Haven Pebble / Crushed Alpine Gravel)
  const pullOffGravelMat = new THREE.MeshStandardMaterial({
    map: pebbleDiff,
    normalMap: pebbleNor,
    normalScale: new THREE.Vector2(1.35, 1.35),
    roughnessMap: pebbleRough,
    roughness: 0.94,
    metalness: 0.01,
    color: 0xb4afa4,
    envMapIntensity: 0.32,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  });

  // 185m Summit Mountain Tunnel Ribbed Concrete Liner & Warm Sodium-Amber Ceiling Light Materials
  const tunnelCanvas = document.createElement('canvas');
  tunnelCanvas.width = 512;
  tunnelCanvas.height = 512;
  const tCtx = tunnelCanvas.getContext('2d')!;
  tCtx.fillStyle = '#4e5258';
  tCtx.fillRect(0, 0, 512, 512);
  // Concrete expansion joints & safety wall reflector band
  for (let y = 0; y < 512; y += 64) {
    tCtx.fillStyle = 'rgba(26, 28, 32, 0.42)';
    tCtx.fillRect(0, y, 512, 4);
  }
  for (let x = 0; x < 512; x += 128) {
    tCtx.fillStyle = 'rgba(30, 32, 36, 0.32)';
    tCtx.fillRect(x, 0, 3, 512);
  }
  // White/red Swiss tunnel wall safety guidance stripe along lower wall
  tCtx.fillStyle = '#e6e9ee';
  tCtx.fillRect(0, 412, 512, 22);
  tCtx.fillStyle = '#d4322c';
  for (let x = 0; x < 512; x += 64) {
    tCtx.fillRect(x, 416, 28, 14);
  }
  const tunnelConcreteTex = new THREE.CanvasTexture(tunnelCanvas);
  tunnelConcreteTex.wrapS = THREE.RepeatWrapping;
  tunnelConcreteTex.wrapT = THREE.RepeatWrapping;
  tunnelConcreteTex.colorSpace = THREE.SRGBColorSpace;

  const tunnelWallMat = new THREE.MeshStandardMaterial({
    map: tunnelConcreteTex,
    normalMap: cliffNor,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.84,
    metalness: 0.06,
    emissive: 0x3b220d,
    emissiveIntensity: 0.52,
    envMapIntensity: 0.25,
    side: THREE.DoubleSide,
  });

  const tunnelLightMat = new THREE.MeshStandardMaterial({
    color: 0xffb35c,
    emissive: 0xff9228,
    emissiveIntensity: 3.4,
    roughness: 0.2,
    metalness: 0.05,
    toneMapped: false,
  });

  // Selective Cliff Stone Retaining Wall Material
  const wallMat = new THREE.MeshStandardMaterial({
    map: cliffDiff,
    normalMap: cliffNor,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughnessMap: cliffRough,
    roughness: 0.92,
    metalness: 0.03,
    color: 0x8f969e,
    side: THREE.DoubleSide,
  });

  // Guardrails, Posts & Curve Chevrons
  const railMat = new THREE.MeshStandardMaterial({
    color: 0xbac2cc,
    roughness: 0.38,
    metalness: 0.72,
  });
  const postMat = new THREE.MeshStandardMaterial({
    color: 0x6c7480,
    roughness: 0.6,
    metalness: 0.48,
  });
  const delineatorMat = new THREE.MeshStandardMaterial({
    color: 0xf4f6f9,
    roughness: 0.45,
    metalness: 0.05,
  });
  const chevronTex = createChevronSignTexture();
  const chevronMat = new THREE.MeshStandardMaterial({
    map: chevronTex,
    roughness: 0.4,
    metalness: 0.08,
  });

  // Multi-Tiered Alpha-Cutout Norway Spruce Pines (3,800+ instances!)
  const pineTrunkGeo = new THREE.CylinderGeometry(0.14, 0.38, 8.8, 6);
  pineTrunkGeo.translate(0, 4.4, 0);
  const pineTrunkMat = new THREE.MeshStandardMaterial({
    color: 0x453121,
    roughness: 0.95,
  });

  const spruceAlphaTex = createSpruceFoliageAlphaTexture(maxAnisotropy);
  const pineFoliageGeo = createMergedSpruceFoliageGeometry();
  const pineFoliageMat = new THREE.MeshStandardMaterial({
    map: spruceAlphaTex,
    color: 0xe6f2dc,
    emissive: 0x071206,
    emissiveIntensity: 0.14,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.80,
    metalness: 0.02,
    envMapIntensity: 0.52,
  });
  attachFoliageAoAndRimShader(pineFoliageMat, sunUniforms);

  // 3D Roadside Grass & Alpine Daisies/Buttercups (17,500+ tufts with GPU wind sway & 74m cull!)
  const grassBladeTex = createGrassBladeAlphaTexture();
  const grassTuftGeo = createCrossedTuftGeometry(0.88, 0.62);
  const grassTuftMat = new THREE.MeshStandardMaterial({
    map: grassBladeTex,
    alphaTest: 0.38,
    side: THREE.DoubleSide,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.45,
  });
  attachWindSwayAndDistanceCull(grassTuftMat, timeUniform, 74.0);

  const flowerTex = createWildflowerAlphaTexture();
  const wildflowerGeo = createCrossedTuftGeometry(0.76, 0.58);
  const wildflowerMat = new THREE.MeshStandardMaterial({
    map: flowerTex,
    alphaTest: 0.38,
    side: THREE.DoubleSide,
    roughness: 0.82,
    metalness: 0.0,
    envMapIntensity: 0.45,
  });
  attachWindSwayAndDistanceCull(wildflowerMat, timeUniform, 70.0);

  // Displaced Granite Shoreline & Cliff Boulders
  const rockGeo = createDisplacedGraniteBoulderGeometry();
  const rockMat = new THREE.MeshStandardMaterial({
    map: cliffDiff,
    normalMap: cliffNor,
    normalScale: new THREE.Vector2(1.5, 1.5),
    roughnessMap: cliffRough,
    roughness: 0.92,
    metalness: 0.03,
    color: 0x9aa1aa,
  });

  // Swiss Chalet Village Materials
  const chaletStoneMat = new THREE.MeshStandardMaterial({
    map: cliffDiff,
    normalMap: cliffNor,
    roughness: 0.92,
    color: 0xb5b8bc,
  });
  const timberPlankTex = createTimberPlankTexture();
  const chaletTimberMat = new THREE.MeshStandardMaterial({
    map: timberPlankTex,
    roughness: 0.86,
    metalness: 0.02,
  });
  const chaletRoofMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.84,
    metalness: 0.05,
  });
  const chaletWindowTex = createChaletWindowTexture();
  const chaletWindowMat = new THREE.MeshStandardMaterial({
    map: chaletWindowTex,
    roughness: 0.35,
    metalness: 0.1,
  });
  const fenceWoodMat = new THREE.MeshStandardMaterial({
    color: 0x6e533b,
    roughness: 0.92,
  });

  const waterNormalsTex = createSeamlessWaterNormalsTexture();

  disposables.push(
    terrainMat,
    roadMat,
    junctionApronMat,
    pullOffGravelMat,
    tunnelConcreteTex,
    tunnelWallMat,
    tunnelLightMat,
    wallMat,
    railMat,
    postMat,
    delineatorMat,
    chevronTex,
    chevronMat,
    pineTrunkGeo,
    pineTrunkMat,
    spruceAlphaTex,
    pineFoliageGeo,
    pineFoliageMat,
    grassBladeTex,
    grassTuftGeo,
    grassTuftMat,
    flowerTex,
    wildflowerGeo,
    wildflowerMat,
    rockGeo,
    rockMat,
    chaletStoneMat,
    timberPlankTex,
    chaletTimberMat,
    chaletRoofMat,
    chaletWindowTex,
    chaletWindowMat,
    fenceWoodMat,
    waterNormalsTex,
  );

  return {
    terrainMat,
    roadMat,
    junctionApronMat,
    pullOffGravelMat,
    tunnelWallMat,
    tunnelLightMat,
    wallMat,
    railMat,
    postMat,
    delineatorMat,
    chevronMat,
    pineTrunkGeo,
    pineTrunkMat,
    pineFoliageGeo,
    pineFoliageMat,
    grassTuftGeo,
    grassTuftMat,
    wildflowerGeo,
    wildflowerMat,
    rockGeo,
    rockMat,
    chaletStoneMat,
    chaletTimberMat,
    chaletRoofMat,
    chaletWindowMat,
    fenceWoodMat,
    waterNormalsTex,
    updateTime: (elapsedSec: number) => {
      timeUniform.value = elapsedSec;
    },
    syncSunLighting: (sunDir: THREE.Vector3, sunColorHex: number) => {
      sunUniforms.uSunDir.value.copy(sunDir).normalize();
      sunUniforms.uSunColor.value.setHex(sunColorHex);
    },
    applyFoliageShader: (mat: THREE.MeshStandardMaterial, heightRange?: FoliageHeightRange) => {
      attachFoliageAoAndRimShader(mat, sunUniforms, heightRange);
    },
    dispose: () => {
      disposed = true;
      asphaltImg.onload = null;
      roadDiffuseTex.dispose();
      apronDiffuseTex.dispose();
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}
