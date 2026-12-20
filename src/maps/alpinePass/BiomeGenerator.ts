import { mulberry32 } from './noise';
import {
  ALPINE_STREAM_CONFIG,
  type AlpineBiome,
  type ChunkBoundaryState,
  type RoadSample,
} from './types';

export interface GeneratedChunkRoad {
  chunkIndex: number;
  biome: AlpineBiome;
  cliffSide: -1 | 1;
  samples: RoadSample[];
  endState: ChunkBoundaryState;
}

const BIOME_WEIGHTS: Record<AlpineBiome, readonly [number, number, number, number]> = {
  valley: [1, 0, 0, 0],
  gorge: [0, 1, 0, 0],
  hairpin: [0, 0, 1, 0],
  summit: [0, 0, 0, 1],
};

function chooseNextBiome(
  current: AlpineBiome,
  elevation: number,
  rand: () => number,
): { biome: AlpineBiome; length: number } {
  // Natural alpine elevation journey: Valley -> Gorge -> Hairpin climb -> Snowy Summit -> Descent
  if (current === 'valley') {
    if (rand() < 0.55) return { biome: 'hairpin', length: 2 };
    return { biome: 'gorge', length: 2 };
  }
  if (current === 'gorge') {
    if (elevation > 85) return { biome: 'summit', length: 2 };
    return rand() < 0.65 ? { biome: 'hairpin', length: 2 } : { biome: 'valley', length: 1 };
  }
  if (current === 'hairpin') {
    if (elevation >= 76) return { biome: 'summit', length: 2 };
    return rand() < 0.55 ? { biome: 'gorge', length: 2 } : { biome: 'summit', length: 2 };
  }
  // Summit descends into scenic valley or cliffside gorge
  return rand() < 0.55 ? { biome: 'valley', length: 2 } : { biome: 'gorge', length: 2 };
}

export function createInitialBoundaryState(): ChunkBoundaryState {
  return {
    chunkIndex: 0,
    arcDistance: 0,
    x: 0,
    y: 22,
    z: 0,
    heading: 0, // Faces -Z initially
    curvature: 0,
    slope: 0.015,
    biome: 'valley',
    cliffSide: 1,
    biomeChunksRemaining: 1, // First chunk = scenic Valley -> immediately into dramatic Hairpins!
    worldNoiseOffsetX: 0,
    worldNoiseOffsetZ: 0,
  };
}

/**
 * Generates one C1/C2-continuous 300 m road chunk starting from the exact position,
 * heading, elevation, curvature, and slope of `prevState`.
 * Zero seams, zero kinks, zero repetition!
 */
export function generateNextChunkRoad(
  prevState: ChunkBoundaryState,
  worldSeed = 202604,
): GeneratedChunkRoad {
  const chunkIndex = prevState.chunkIndex;
  const rand = mulberry32(worldSeed + chunkIndex * 7919);

  let nextBiome = prevState.biome;
  let remaining = prevState.biomeChunksRemaining;
  let cliffSide = prevState.cliffSide;

  if (remaining <= 0) {
    const picked = chooseNextBiome(prevState.biome, prevState.y, rand);
    nextBiome = picked.biome;
    remaining = picked.length;
    cliffSide = rand() < 0.5 ? -1 : 1;
  }

  const prevWeights = BIOME_WEIGHTS[prevState.biome];
  const nextWeights = BIOME_WEIGHTS[nextBiome];

  const steps = ALPINE_STREAM_CONFIG.samplesPerChunk;
  const ds = ALPINE_STREAM_CONFIG.chunkLengthMeters / steps;

  // Deterministic curvature & grade profiles per biome
  const turnSign = chunkIndex % 2 === 0 ? 1 : -1;
  const ampCurve = (min: number, max: number): number => min + rand() * (max - min);

  let peakCurvature1 = 0;
  let peakCurvature2 = 0;
  let targetSlope = 0;

  if (nextBiome === 'valley') {
    peakCurvature1 = turnSign * ampCurve(0.0018, 0.0042);
    peakCurvature2 = -turnSign * ampCurve(0.0015, 0.0038);
    // Gentle valley cruise leaning slightly toward base elevation ~24 m
    targetSlope = prevState.y > 46 ? -0.045 : prevState.y < 18 ? 0.025 : (rand() - 0.45) * 0.03;
  } else if (nextBiome === 'gorge') {
    peakCurvature1 = cliffSide * ampCurve(0.0035, 0.0068);
    peakCurvature2 = -cliffSide * ampCurve(0.0028, 0.0055);
    targetSlope = prevState.y > 110 ? -0.035 : 0.035 + rand() * 0.025;
  } else if (nextBiome === 'hairpin') {
    // Classic sweeping Furka Pass S-switchbacks (radius ~38–52 m => curvature ~0.019–0.026)
    peakCurvature1 = turnSign * ampCurve(0.0135, 0.0195);
    peakCurvature2 = -turnSign * ampCurve(0.0145, 0.021);
    targetSlope = prevState.y > 128 ? -0.055 : 0.052 + rand() * 0.022;
  } else {
    // Snowy Summit Pass — flowing wide high-elevation ridge bends & vistas
    peakCurvature1 = turnSign * ampCurve(0.0025, 0.0058);
    peakCurvature2 = -turnSign * ampCurve(0.002, 0.0052);
    targetSlope = prevState.y > 142 ? -0.048 : prevState.y < 92 ? 0.035 : -0.02;
  }

  let x = prevState.x;
  let y = prevState.y;
  let z = prevState.z;
  let heading = prevState.heading;
  let arcDistance = prevState.arcDistance;

  const samples: RoadSample[] = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;

    // Cosine ease in/out so curvature and slope hit ZERO/matched end states seamlessly at chunk seams
    const seamBlend = 0.5 - 0.5 * Math.cos(Math.min(t / 0.22, 1) * Math.PI);
    const wave =
      nextBiome === 'hairpin'
        ? Math.sin(t * Math.PI * 2) * (t < 0.5 ? Math.abs(peakCurvature1) : Math.abs(peakCurvature2)) * turnSign
        : Math.sin(t * Math.PI) * peakCurvature1 + Math.sin(t * Math.PI * 2) * peakCurvature2 * 0.55;

    // Damp curvature neatly to 0 at both chunk ends for guaranteed C2-like straight-seam transition
    const endWindow = Math.sin(t * Math.PI);
    const curvature =
      i === 0
        ? prevState.curvature
        : prevState.curvature * (1 - seamBlend) * (1 - t) + wave * endWindow;

    const slope =
      prevState.slope * (1 - seamBlend) +
      (prevState.slope * (1 - Math.sin(t * Math.PI)) + targetSlope * Math.sin(t * Math.PI)) * seamBlend;

    // Unit horizontal forward (Drive Vibe convention: heading=0 faces -Z, +heading turns left)
    const sinH = Math.sin(heading);
    const cosH = Math.cos(heading);
    const htx = -sinH;
    const htz = -cosH;
    const rx = cosH;
    const rz = -sinH;

    const dyFactor = slope;
    const norm3 = Math.hypot(htx, dyFactor, htz) || 1;

    const bw = 0.5 - 0.5 * Math.cos(Math.min(t / 0.45, 1) * Math.PI);
    const w0 = prevWeights[0] * (1 - bw) + nextWeights[0] * bw;
    const w1 = prevWeights[1] * (1 - bw) + nextWeights[1] * bw;
    const w2 = prevWeights[2] * (1 - bw) + nextWeights[2] * bw;
    const w3 = prevWeights[3] * (1 - bw) + nextWeights[3] * bw;

    samples.push({
      arcDistance,
      x,
      y,
      z,
      tx: htx / norm3,
      ty: dyFactor / norm3,
      tz: htz / norm3,
      rx,
      rz,
      curvature,
      heading,
      slope,
      biome: nextBiome,
      valleyWeight: w0,
      gorgeWeight: w1,
      hairpinWeight: w2,
      summitWeight: w3,
      cliffSide,
    });

    if (i < steps) {
      // Advance along arc step
      x += htx * ds;
      z += htz * ds;
      y = Math.max(8, Math.min(185, y + slope * ds));
      heading += curvature * ds;
      arcDistance += ds;
    }
  }

  const last = samples[samples.length - 1];
  const endState: ChunkBoundaryState = {
    chunkIndex: chunkIndex + 1,
    arcDistance: last.arcDistance,
    x: last.x,
    y: last.y,
    z: last.z,
    heading: last.heading,
    curvature: last.curvature,
    slope: last.slope,
    biome: nextBiome,
    cliffSide,
    biomeChunksRemaining: remaining - 1,
    worldNoiseOffsetX: prevState.worldNoiseOffsetX,
    worldNoiseOffsetZ: prevState.worldNoiseOffsetZ,
  };

  return {
    chunkIndex,
    biome: nextBiome,
    cliffSide,
    samples,
    endState,
  };
}
