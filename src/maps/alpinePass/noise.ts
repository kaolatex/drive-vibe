/**
 * Deterministic Seeded PRNG, 2D Gradient/Value Noise, and
 * Domain-Warped Ridged Multifractal FBM (`pow(1.0 - abs(snoise), power)`)
 * for razor-sharp Swiss Alps ridges & vertical Lauterbrunnen granite cliff walls.
 */
export function hash2(ix: number, iz: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0 || 1e-6));
  return t * t * (3 - 2 * t);
}

export function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0 || 1e-6));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Signed smooth 2D noise in [-1, +1] using quintic C2 interpolation (zero grid crease artifacts). */
export function signedNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz) * 2 - 1;
}

/** Unsigned FBM in [0, 1]. */
export function fbm2D(x: number, z: number, octaves = 4): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    val += amp * (signedNoise2D(x * freq, z * freq) * 0.5 + 0.5);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return val / norm;
}

/**
 * Musgrave-style Ridged Multifractal FBM with Domain Warping:
 * Evaluates `pow(1.0 - abs(noise), sharpness)` weighted by previous octave feedback,
 * producing authentic razor-sharp Swiss arêtes, glacial cirques, and steep granite walls.
 */
export function domainWarpedRidgedFbm(
  x: number,
  z: number,
  octaves = 5,
  sharpness = 2.15,
  warpStrength = 0.42,
): number {
  // 1st-order domain warp breaks axial grid alignment into natural tectonic folds
  const wx =
    x +
    signedNoise2D(x * 0.65 + 13.7, z * 0.65 - 8.3) * warpStrength +
    signedNoise2D(x * 1.4 - 4.1, z * 1.4 + 9.2) * (warpStrength * 0.45);
  const wz =
    z +
    signedNoise2D(x * 0.65 - 19.4, z * 0.65 + 6.1) * warpStrength +
    signedNoise2D(x * 1.4 + 7.8, z * 1.4 - 11.5) * (warpStrength * 0.45);

  let sum = 0;
  let freq = 1.0;
  let amp = 0.55;
  let weight = 1.0;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    const n = signedNoise2D(wx * freq + i * 17.3, wz * freq - i * 11.9);
    let signal = 1.0 - Math.abs(n);
    signal = Math.pow(Math.max(0, signal), sharpness);
    signal *= weight;
    weight = clamp01(signal * 1.85);
    sum += signal * amp;
    norm += amp;
    freq *= 2.12;
    amp *= 0.5;
  }

  return clamp01(sum / (norm * 0.72));
}
