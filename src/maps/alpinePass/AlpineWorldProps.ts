import * as THREE from 'three';
import { Water } from 'three/examples/jsm/objects/Water.js';
import {
  buildInstancedAssetGroup,
  disposeNormalizedGlbParts,
  loadNormalizedGlbParts,
  type InstancedAssetGroup,
  type LoadNormalizedGlbOptions,
} from '../../world/EnvAssetInstancer';
import type { AlpineMaterialBundle } from './AlpineMaterials';
import type { BuiltValleyLayout } from './AlpineValleyLayout';
import { clamp01, fbm2D, lerp, mulberry32 } from './noise';
import { ALPINE_MODEL_PATHS, ALPINE_VALLEY_CONFIG, type SwissSignSpec } from './types';

export interface BuiltAlpineProps {
  readonly group: THREE.Group;
  readonly water: Water;
  readonly stats: {
    pines: number;
    grassTufts: number;
    wildflowers: number;
    chalets: number;
    boulders: number;
    signs: number;
  };
  updateWater: (
    dt: number,
    sunDir: THREE.Vector3,
    sunColorHex?: number,
    nightGlowFactor?: number,
    cameraPos?: THREE.Vector3,
  ) => void;
  dispose: () => void;
}

/** Helper to merge multiple oriented/positioned BufferGeometries into one single draw-call geometry. */
function mergePartGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (const g of parts) {
    const gp = g.attributes.position as THREE.BufferAttribute;
    const gn = g.attributes.normal as THREE.BufferAttribute;
    const gu = g.attributes.uv as THREE.BufferAttribute | undefined;
    const gi = g.index;
    const base = pos.length / 3;

    for (let i = 0; i < gp.count; i++) {
      pos.push(gp.getX(i), gp.getY(i), gp.getZ(i));
      norm.push(gn.getX(i), gn.getY(i), gn.getZ(i));
      uvs.push(gu ? gu.getX(i) : 0, gu ? gu.getY(i) : 0);
    }
    if (gi) {
      for (let i = 0; i < gi.count; i++) {
        idx.push(base + gi.getX(i));
      }
    } else {
      for (let i = 0; i < gp.count; i++) {
        idx.push(base + i);
      }
    }
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  out.setIndex(idx);
  return out;
}

/**
 * Builds detailed multi-material Bernese Oberland Swiss Chalet part geometries
 * (1: stone plinth, 2: timber walls + gable + balcony, 3: overhanging pitched roof, 4: windows & flowerboxes).
 */
function createSwissChaletGeometries(): {
  stoneGeo: THREE.BufferGeometry;
  timberGeo: THREE.BufferGeometry;
  roofGeo: THREE.BufferGeometry;
  windowGeo: THREE.BufferGeometry;
} {
  const mergeBoxes = (
    boxes: Array<{ cx: number; cy: number; cz: number; sx: number; sy: number; sz: number }>,
  ): THREE.BufferGeometry =>
    mergePartGeometries(
      boxes.map((b) => {
        const g = new THREE.BoxGeometry(b.sx, b.sy, b.sz);
        g.translate(b.cx, b.cy, b.cz);
        return g;
      }),
    );

  const stoneGeo = mergeBoxes([
    { cx: 0, cy: -0.72, cz: 0, sx: 8.6, sy: 3.75, sz: 10.8 },
    { cx: 0, cy: 0.45, cz: 5.75, sx: 2.4, sy: 1.1, sz: 0.9 },
  ]);

  const timberGeo = mergeBoxes([
    { cx: 0, cy: 3.15, cz: 0, sx: 8.4, sy: 4.0, sz: 10.4 },
    { cx: 0, cy: 5.75, cz: 0, sx: 5.6, sy: 1.35, sz: 10.2 },
    { cx: 0, cy: 6.75, cz: 0, sx: 2.6, sy: 0.95, sz: 10.0 },
    { cx: 0, cy: 3.25, cz: 5.75, sx: 8.6, sy: 0.22, sz: 1.35 },
    { cx: 0, cy: 3.82, cz: 6.34, sx: 8.6, sy: 0.88, sz: 0.16 },
    { cx: -4.22, cy: 3.82, cz: 5.75, sx: 0.16, sy: 0.88, sz: 1.25 },
    { cx: 4.22, cy: 3.82, cz: 5.75, sx: 0.16, sy: 0.88, sz: 1.25 },
    { cx: -3.2, cy: 2.75, cz: 5.55, sx: 0.24, sy: 0.85, sz: 0.9 },
    { cx: 3.2, cy: 2.75, cz: 5.55, sx: 0.24, sy: 0.85, sz: 0.9 },
    { cx: 0, cy: 7.35, cz: 0, sx: 0.35, sy: 0.38, sz: 12.6 },
  ]);

  const roofSlopeL = new THREE.BoxGeometry(6.1, 0.28, 12.8);
  roofSlopeL.rotateZ(0.47);
  roofSlopeL.translate(-2.52, 6.22, 0);

  const roofSlopeR = new THREE.BoxGeometry(6.1, 0.28, 12.8);
  roofSlopeR.rotateZ(-0.47);
  roofSlopeR.translate(2.52, 6.22, 0);

  const chimney = new THREE.BoxGeometry(0.85, 1.8, 0.85);
  chimney.translate(1.8, 7.1, -2.2);

  const roofGeo = mergePartGeometries([roofSlopeL, roofSlopeR, chimney]);

  const windowGeo = mergeBoxes([
    { cx: -2.2, cy: 2.15, cz: 5.22, sx: 1.45, sy: 1.25, sz: 0.12 },
    { cx: 2.2, cy: 2.15, cz: 5.22, sx: 1.45, sy: 1.25, sz: 0.12 },
    { cx: -2.1, cy: 4.35, cz: 5.22, sx: 1.45, sy: 1.25, sz: 0.12 },
    { cx: 2.1, cy: 4.35, cz: 5.22, sx: 1.45, sy: 1.25, sz: 0.12 },
    { cx: 0, cy: 5.85, cz: 5.12, sx: 1.2, sy: 1.05, sz: 0.12 },
    { cx: -2.1, cy: 4.25, cz: -5.22, sx: 1.45, sy: 1.25, sz: 0.12 },
    { cx: 2.1, cy: 4.25, cz: -5.22, sx: 1.45, sy: 1.25, sz: 0.12 },
    { cx: -4.22, cy: 4.2, cz: -1.8, sx: 0.12, sy: 1.2, sz: 1.4 },
    { cx: -4.22, cy: 4.2, cz: 1.8, sx: 0.12, sy: 1.2, sz: 1.4 },
    { cx: 4.22, cy: 4.2, cz: -1.8, sx: 0.12, sy: 1.2, sz: 1.4 },
    { cx: 4.22, cy: 4.2, cz: 1.8, sx: 0.12, sy: 1.2, sz: 1.4 },
  ]);

  return { stoneGeo, timberGeo, roofGeo, windowGeo };
}

function createPastureFenceSegmentGeometry(): THREE.BufferGeometry {
  const post = new THREE.BoxGeometry(0.14, 1.25, 0.14);
  post.translate(-1.75, 0.55, 0);
  const rail1 = new THREE.BoxGeometry(3.55, 0.1, 0.07);
  rail1.translate(0, 0.92, 0);
  const rail2 = new THREE.BoxGeometry(3.55, 0.1, 0.07);
  rail2.translate(0, 0.52, 0);
  return mergePartGeometries([post, rail1, rail2]);
}

/**
 * Renders a crisp Swiss Cantonal Blue & White Directional Road Sign CanvasTexture (`#0057A3`).
 */
function createSwissDirectionSignTexture(
  lines: SwissSignSpec['lines'],
  headerBadge = 'CH · BERNESE ALPS',
): THREE.CanvasTexture {
  const w = 512;
  const h = 272;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Authentic Swiss Hauptstrasse Blue (#0057A3) background + crisp reflective white border
  ctx.fillStyle = '#f5f8fc';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#0055a4';
  ctx.fillRect(10, 10, w - 20, h - 20);

  // Inner thin white inset rule
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
  ctx.lineWidth = 3.5;
  ctx.strokeRect(18, 18, w - 36, h - 36);

  // Top Swiss route shield bar
  ctx.fillStyle = '#d8232a';
  ctx.fillRect(28, 28, 34, 28);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(42, 33, 6, 18);
  ctx.fillRect(36, 39, 18, 6);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.84)';
  ctx.font = '700 17px "Segoe UI", Arial, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(headerBadge, 74, 42);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
  ctx.fillRect(28, 66, w - 56, 2);

  // Destination rows with crisp arrows
  const rowCount = Math.min(3, lines.length);
  const startY = 104;
  const rowStep = 58;

  for (let i = 0; i < rowCount; i++) {
    const item = lines[i];
    const y = startY + i * rowStep;

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 30px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(item.label, 32, y);

    // High-contrast white directional arrow pill on the right
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.fillRect(w - 86, y - 21, 54, 42);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 32px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(item.arrow, w - 59, y + 1);
  }
  ctx.textAlign = 'left';

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds the 120m Swiss Stone & Steel Arch Bridge spanning the Glacial River Gorge
 * (`x: -252 -> -132, z = -235`) with parabolic twin arch ribs, vertical spandrel piers,
 * structural box-girder deck, stone end-abutments, and side parapets.
 */
function buildGlacierArchBridge(
  layout: BuiltValleyLayout,
  mats: AlpineMaterialBundle,
  parent: THREE.Group,
  disposables: Array<{ dispose: () => void }>,
): void {
  const b = layout.bridgeSpec;
  const span = b.xMax - b.xMin;
  const halfDeck = b.deckWidth * 0.5;
  const segs = 28;

  const evalDeckY = (x: number): number => {
    const u = clamp01((x - b.xMin) / span);
    const base = lerp(b.westBankY, b.eastBankY, u);
    const arch = Math.sin(u * Math.PI);
    const lift = Math.max(2.6, b.crestY - (b.eastBankY + b.westBankY) * 0.5);
    return base + arch * arch * lift;
  };

  const stoneParts: THREE.BufferGeometry[] = [];
  const steelParts: THREE.BufferGeometry[] = [];

  // 1. Segmented curved concrete/stone box-girder deck + twin raised side curb parapets
  for (let i = 0; i < segs; i++) {
    const x0 = lerp(b.xMin, b.xMax, i / segs);
    const x1 = lerp(b.xMin, b.xMax, (i + 1) / segs);
    const xm = (x0 + x1) * 0.5;
    const ym = (evalDeckY(x0) + evalDeckY(x1)) * 0.5;
    const pitch = Math.atan2(evalDeckY(x1) - evalDeckY(x0), x1 - x0);
    const segLen = x1 - x0 + 0.18;

    const girder = new THREE.BoxGeometry(segLen, 0.95, b.deckWidth + 0.5);
    girder.rotateZ(pitch);
    girder.translate(xm, ym - 0.46, b.zCenter);
    stoneParts.push(girder);

    for (const side of [-1, 1] as const) {
      const curb = new THREE.BoxGeometry(segLen, 0.48, 0.46);
      curb.rotateZ(pitch);
      curb.translate(xm, ym + 0.24, b.zCenter + side * (halfDeck - 0.15));
      stoneParts.push(curb);

      const topRail = new THREE.BoxGeometry(segLen, 0.14, 0.16);
      topRail.rotateZ(pitch);
      topRail.translate(xm, ym + 0.96, b.zCenter + side * (halfDeck - 0.15));
      steelParts.push(topRail);

      const midRail = new THREE.BoxGeometry(segLen, 0.1, 0.12);
      midRail.rotateZ(pitch);
      midRail.translate(xm, ym + 0.68, b.zCenter + side * (halfDeck - 0.15));
      steelParts.push(midRail);
    }

    if (i % 2 === 0) {
      for (const side of [-1, 1] as const) {
        const post = new THREE.BoxGeometry(0.16, 0.65, 0.18);
        post.translate(x0, evalDeckY(x0) + 0.72, b.zCenter + side * (halfDeck - 0.15));
        steelParts.push(post);
      }
    }
  }

  // 2. Massive Stone Bank Abutment Towers on East & West River Gorge Rims
  for (const endX of [b.xMin + 3.5, b.xMax - 3.5]) {
    const dy = evalDeckY(endX);
    const abut = new THREE.BoxGeometry(8.5, 13.5, b.deckWidth + 2.2);
    abut.translate(endX, dy - 6.6, b.zCenter);
    stoneParts.push(abut);

    for (const side of [-1, 1] as const) {
      const pylon = new THREE.BoxGeometry(1.6, 2.2, 1.4);
      pylon.translate(endX, dy + 1.05, b.zCenter + side * (halfDeck + 0.2));
      stoneParts.push(pylon);
    }
  }

  // 3. Twin Parabolic Arch Ribs spanning the River Gorge + Vertical Spandrel Columns
  const archXMin = b.xMin + 9.0;
  const archXMax = b.xMax - 9.0;
  const archSegs = 22;
  const evalArchY = (x: number): number => {
    const u = clamp01((x - archXMin) / (archXMax - archXMin));
    const springY = 17.6;
    const crownY = b.crestY - 1.35;
    return springY + Math.sin(u * Math.PI) * (crownY - springY);
  };

  for (let i = 0; i < archSegs; i++) {
    const ax0 = lerp(archXMin, archXMax, i / archSegs);
    const ax1 = lerp(archXMin, archXMax, (i + 1) / archSegs);
    const ay0 = evalArchY(ax0);
    const ay1 = evalArchY(ax1);
    const len = Math.hypot(ax1 - ax0, ay1 - ay0) + 0.22;
    const ang = Math.atan2(ay1 - ay0, ax1 - ax0);

    for (const side of [-1, 1] as const) {
      const rib = new THREE.BoxGeometry(len, 1.05, 0.95);
      rib.rotateZ(ang);
      rib.translate((ax0 + ax1) * 0.5, (ay0 + ay1) * 0.5, b.zCenter + side * (halfDeck - 1.6));
      stoneParts.push(rib);
    }

    // Cross-bracing strut between the two arch ribs
    if (i % 3 === 1) {
      const brace = new THREE.BoxGeometry(0.65, 0.65, (halfDeck - 1.6) * 2);
      brace.translate((ax0 + ax1) * 0.5, (ay0 + ay1) * 0.5, b.zCenter);
      steelParts.push(brace);
    }

    // Vertical spandrel columns rising from arch rib up to bridge girder underside
    if (i > 0 && i % 2 === 0) {
      const deckUnderY = evalDeckY(ax0) - 0.85;
      const colH = deckUnderY - ay0;
      if (colH > 0.45) {
        for (const side of [-1, 1] as const) {
          const col = new THREE.BoxGeometry(0.75, colH + 0.3, 0.75);
          col.translate(ax0, ay0 + colH * 0.5, b.zCenter + side * (halfDeck - 1.6));
          stoneParts.push(col);
        }
      }
    }
  }

  const bridgeStoneGeo = mergePartGeometries(stoneParts);
  const bridgeSteelGeo = mergePartGeometries(steelParts);

  const bridgeStoneMesh = new THREE.Mesh(bridgeStoneGeo, mats.chaletStoneMat);
  bridgeStoneMesh.name = 'GlacierArchBridgeStone';
  bridgeStoneMesh.castShadow = true;
  bridgeStoneMesh.receiveShadow = true;

  const bridgeSteelMesh = new THREE.Mesh(bridgeSteelGeo, mats.railMat);
  bridgeSteelMesh.name = 'GlacierArchBridgeSteel';
  bridgeSteelMesh.castShadow = true;
  bridgeSteelMesh.receiveShadow = true;

  parent.add(bridgeStoneMesh, bridgeSteelMesh);
  disposables.push(bridgeStoneGeo, bridgeSteelGeo);
}

/**
 * Builds the 185m High-Alpine Summit Mountain Tunnel (`x: -93 -> +92, z = -850`)
 * complete with Horseshoe Concrete Vault Liner, Raised Safety Curbs, East & West Stone/Concrete
 * Portal Headwalls & Wing-Walls, 30 Glowing Warm Amber Ceiling Fixtures, and 3 Interior PointLights!
 */
function buildSummitMountainTunnel(
  layout: BuiltValleyLayout,
  mats: AlpineMaterialBundle,
  parent: THREE.Group,
  disposables: Array<{ dispose: () => void }>,
): THREE.PointLight[] {
  const t = layout.tunnelSpec;
  const xSegs = 24;
  const archSegs = 14;
  const innerR = t.halfWidth - 0.1; // 7.1m
  const springOffset = 3.4;

  const evalFloorY = (x: number): number => {
    const u = clamp01((x - t.xMin) / (t.xMax - t.xMin));
    return lerp(t.westPortalY, t.eastPortalY, u);
  };

  // Profile points around horseshoe cross-section: left floor -> left springline -> circular arch -> right springline -> right floor
  const profileYZ: Array<{ dy: number; dz: number; u: number }> = [];
  profileYZ.push({ dy: -0.25, dz: -innerR, u: 0.0 });
  profileYZ.push({ dy: springOffset, dz: -innerR, u: 0.16 });
  for (let a = 1; a < archSegs; a++) {
    const theta = Math.PI - (a / archSegs) * Math.PI; // PI (left, -innerR) -> 0 (right, +innerR)
    profileYZ.push({
      dy: springOffset + Math.sin(theta) * innerR,
      dz: Math.cos(theta) * innerR,
      u: 0.16 + (a / archSegs) * 0.68,
    });
  }
  profileYZ.push({ dy: springOffset, dz: innerR, u: 0.84 });
  profileYZ.push({ dy: -0.25, dz: innerR, u: 1.0 });

  const profCount = profileYZ.length;
  const vaultPos: number[] = [];
  const vaultUv: number[] = [];
  const vaultIdx: number[] = [];

  // Extend concrete barrel 1.2m past each portal headwall so zero cliff crack ever peeks in
  const xStart = t.xMin - 1.2;
  const xEnd = t.xMax + 1.2;

  for (let ix = 0; ix <= xSegs; ix++) {
    const frac = ix / xSegs;
    const wx = lerp(xStart, xEnd, frac);
    const fy = evalFloorY(wx);
    const vTex = (wx - xStart) / 10.0;

    for (let ip = 0; ip < profCount; ip++) {
      const p = profileYZ[ip];
      vaultPos.push(wx, fy + p.dy, t.zCenter + p.dz);
      vaultUv.push(vTex, (1.0 - Math.abs(p.u - 0.5) * 2.0) * 1.4);
    }

    if (ix < xSegs) {
      const rowA = ix * profCount;
      const rowB = (ix + 1) * profCount;
      for (let ip = 0; ip < profCount - 1; ip++) {
        const a = rowA + ip;
        const b = rowA + ip + 1;
        const c = rowB + ip;
        const d = rowB + ip + 1;
        // Inward-facing normals (DoubleSide enabled on tunnelWallMat as well)
        vaultIdx.push(a, c, b, b, c, d);
      }
    }
  }

  const vaultGeo = new THREE.BufferGeometry();
  vaultGeo.setAttribute('position', new THREE.Float32BufferAttribute(vaultPos, 3));
  vaultGeo.setAttribute('uv', new THREE.Float32BufferAttribute(vaultUv, 2));
  vaultGeo.setIndex(vaultIdx);
  vaultGeo.computeVertexNormals();

  const vaultMesh = new THREE.Mesh(vaultGeo, mats.tunnelWallMat);
  vaultMesh.name = 'SummitTunnelConcreteVault';
  vaultMesh.receiveShadow = true;
  parent.add(vaultMesh);
  disposables.push(vaultGeo);

  // Raised Concrete Tunnel Side Curbs / Emergency Walkways + East & West Portal Architecture
  const portalParts: THREE.BufferGeometry[] = [];
  const halfRoad = ALPINE_VALLEY_CONFIG.roadWidth * 0.5; // 5.6m
  const curbW = innerR - halfRoad + 0.15;
  const totalLen = xEnd - xStart;
  const tunnelPitch = Math.atan2(t.eastPortalY - t.westPortalY, t.xMax - t.xMin);
  const midX = (t.xMin + t.xMax) * 0.5;
  const midY = (t.westPortalY + t.eastPortalY) * 0.5;

  for (const side of [-1, 1] as const) {
    const curb = new THREE.BoxGeometry(totalLen, 0.42, curbW);
    curb.rotateZ(tunnelPitch);
    curb.translate(midX, midY + 0.18, t.zCenter + side * (halfRoad + curbW * 0.5 - 0.08));
    portalParts.push(curb);
  }

  // East (`x = +92`) and West (`x = -93`) Monumental Concrete/Stone Portal Arch Headwalls & Flared Wing-Walls
  for (const portal of [
    { x: t.xMax + 0.6, y: t.eastPortalY, dir: 1 },
    { x: t.xMin - 0.6, y: t.westPortalY, dir: -1 },
  ]) {
    // Left & Right Portal Retaining Pillars framing the archway
    for (const side of [-1, 1] as const) {
      const pillar = new THREE.BoxGeometry(2.6, 13.8, 7.5);
      pillar.translate(portal.x, portal.y + 6.4, t.zCenter + side * (innerR + 3.65));
      portalParts.push(pillar);

      // Flared angled wing-wall anchoring portal into cliffside
      const wing = new THREE.BoxGeometry(6.8, 8.5, 1.4);
      wing.rotateY(side * portal.dir * 0.42);
      wing.translate(
        portal.x + portal.dir * 2.8,
        portal.y + 3.8,
        t.zCenter + side * (innerR + 5.2),
      );
      portalParts.push(wing);
    }

    // Top Portal Lintel Beam & Crown Cornice above arch crown (`springOffset + innerR = 10.5m`)
    const lintel = new THREE.BoxGeometry(2.8, 4.4, (innerR + 7.4) * 2);
    lintel.translate(portal.x, portal.y + springOffset + innerR + 2.05, t.zCenter);
    portalParts.push(lintel);

    const cornice = new THREE.BoxGeometry(3.4, 0.75, (innerR + 7.8) * 2);
    cornice.translate(portal.x, portal.y + springOffset + innerR + 4.35, t.zCenter);
    portalParts.push(cornice);

    // Arch ring voussoir blocks hugging the curved horseshoe opening so cliff cutout edge is 100% framed!
    const ringSegs = 12;
    for (let a = 0; a < ringSegs; a++) {
      const th0 = (a / ringSegs) * Math.PI;
      const th1 = ((a + 1) / ringSegs) * Math.PI;
      const thm = (th0 + th1) * 0.5;
      const rRing = innerR + 1.05;
      const segArc = (Math.PI / ringSegs) * rRing + 0.35;
      const archBlock = new THREE.BoxGeometry(2.7, 2.1, segArc);
      archBlock.rotateX(thm - Math.PI * 0.5);
      archBlock.translate(
        portal.x,
        portal.y + springOffset + Math.sin(thm) * rRing,
        t.zCenter + Math.cos(thm) * rRing,
      );
      portalParts.push(archBlock);
    }
  }

  const portalGeo = mergePartGeometries(portalParts);
  const portalMesh = new THREE.Mesh(portalGeo, mats.chaletStoneMat);
  portalMesh.name = 'SummitTunnelPortalsAndCurbs';
  portalMesh.castShadow = true;
  portalMesh.receiveShadow = true;
  parent.add(portalMesh);
  disposables.push(portalGeo);

  // 30 Warm Sodium-Amber Tunnel Ceiling Light Fixtures (15 pairs every 12m along the 185m vault!)
  const fixtureGeo = new THREE.BoxGeometry(2.2, 0.22, 0.42);
  disposables.push(fixtureGeo);
  const fixturePairs = 15;
  const fixtureInst = new THREE.InstancedMesh(
    fixtureGeo,
    mats.tunnelLightMat,
    fixturePairs * 2,
  );
  const dummy = new THREE.Object3D();
  let fPtr = 0;
  for (let i = 0; i < fixturePairs; i++) {
    const fx = lerp(t.xMin + 8, t.xMax - 8, i / (fixturePairs - 1));
    const fy = evalFloorY(fx);
    for (const side of [-1, 1] as const) {
      const ang = side * 0.52; // ~30 deg off crown along upper vault haunches
      const lx = fx;
      const ly = fy + springOffset + Math.cos(ang) * (innerR - 0.22);
      const lz = t.zCenter + Math.sin(ang) * (innerR - 0.22);
      dummy.position.set(lx, ly, lz);
      dummy.rotation.set(ang, 0, tunnelPitch);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      fixtureInst.setMatrixAt(fPtr++, dummy.matrix);
    }
  }
  fixtureInst.instanceMatrix.needsUpdate = true;
  parent.add(fixtureInst);
  disposables.push(fixtureInst);

  // 2 Warm Interior PointLights (non-shadow-casting + distance-culled when far from tunnel)
  const tunnelPointLights: THREE.PointLight[] = [];
  for (const frac of [0.28, 0.72]) {
    const lx = lerp(t.xMin, t.xMax, frac);
    const ly = evalFloorY(lx) + 8.4;
    const pl = new THREE.PointLight(0xff9638, 38, 114, 1.32);
    pl.position.set(lx, ly, t.zCenter);
    pl.castShadow = false;
    pl.visible = false;
    parent.add(pl);
    tunnelPointLights.push(pl);
  }

  return tunnelPointLights;
}

/**
 * Mounts Swiss Cantonal Blue/White Directional Signposts at every Open-World Road Junction
 * and Scenic Overlook Pull-off, safely set back outside the driving shoulder.
 */
function buildSwissDirectionalSigns(
  layout: BuiltValleyLayout,
  mats: AlpineMaterialBundle,
  parent: THREE.Group,
  disposables: Array<{ dispose: () => void }>,
): number {
  const halfRoad = ALPINE_VALLEY_CONFIG.roadWidth * 0.5;
  const boardGeo = new THREE.BoxGeometry(2.85, 1.52, 0.1);
  const legL = new THREE.CylinderGeometry(0.06, 0.065, 2.9, 8);
  legL.translate(-1.05, 1.4, 0);
  const legR = new THREE.CylinderGeometry(0.06, 0.065, 2.9, 8);
  legR.translate(1.05, 1.4, 0);
  const postPairGeo = mergePartGeometries([legL, legR]);
  disposables.push(boardGeo, postPairGeo);

  let signCount = 0;

  const placeSign = (
    rawX: number,
    rawZ: number,
    yaw: number,
    lines: SwissSignSpec['lines'],
    badge?: string,
  ): void => {
    let sx = rawX;
    let sz = rawZ;
    // Guarantee sign never intrudes onto any asphalt lane!
    const hit = layout.findClosestRoad(sx, sz);
    if (hit && hit.distXZ < halfRoad + 2.6) {
      const side = hit.signedLateral >= 0 ? 1 : -1;
      sx = hit.sample.x + hit.sample.rx * (halfRoad + 3.0) * side;
      sz = hit.sample.z + hit.sample.rz * (halfRoad + 3.0) * side;
    }
    if (layout.getWaterDepth(sx, sz) > -1.2) return;
    const sy = layout.sampleTerrainHeight(sx, sz);

    const tex = createSwissDirectionSignTexture(lines, badge);
    const faceMat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.36,
      metalness: 0.12,
    });
    disposables.push(tex, faceMat);

    const signHolder = new THREE.Group();
    signHolder.position.set(sx, sy, sz);
    signHolder.rotation.y = yaw;

    const postsMesh = new THREE.Mesh(postPairGeo, mats.postMat);
    postsMesh.castShadow = true;
    postsMesh.receiveShadow = true;

    const boardMesh = new THREE.Mesh(boardGeo, faceMat);
    boardMesh.position.y = 2.42;
    boardMesh.castShadow = true;
    boardMesh.receiveShadow = true;

    signHolder.add(postsMesh, boardMesh);
    parent.add(signHolder);
    signCount++;
  };

  for (const jn of layout.junctions) {
    for (const s of jn.signs) {
      placeSign(jn.x + s.offsetX, jn.z + s.offsetZ, s.yaw, s.lines);
    }
  }

  for (const po of layout.pullOffs) {
    const yaw = Math.atan2(-po.tx, -po.tz);
    placeSign(
      po.x - po.tx * (po.halfLength + 3.2) - po.ox * (po.depth * 0.25),
      po.z - po.tz * (po.halfLength + 3.2) - po.oz * (po.depth * 0.25),
      yaw,
      [
        { label: po.name.toUpperCase().slice(0, 18), arrow: '→' },
        { label: 'SCENIC PARKING · P', arrow: '↗' },
      ],
      'PANORAMA VIEWPOINT',
    );
  }

  return signCount;
}

export function buildAlpineWorldProps(
  layout: BuiltValleyLayout,
  mats: AlpineMaterialBundle,
): BuiltAlpineProps {
  const group = new THREE.Group();
  group.name = 'SwissAlpineWorldProps';

  const disposables: Array<{ dispose: () => void }> = [];
  const waterLevel = ALPINE_VALLEY_CONFIG.waterLevel;
  const halfRoad = ALPINE_VALLEY_CONFIG.roadWidth * 0.5;
  const samples = layout.samples;
  const n = samples.length;

  const isNearAnyJunction = (x: number, z: number, radius: number): boolean => {
    const r2 = radius * radius;
    for (let i = 0; i < layout.junctions.length; i++) {
      const j = layout.junctions[i];
      const dx = x - j.x;
      const dz = z - j.z;
      if (dx * dx + dz * dz < r2) return true;
    }
    return false;
  };

  const isBlockedByStructure = (x: number, z: number, pullOffPad = 3.5): boolean => {
    if (layout.isInsideTunnelBore(x, z, 15.0)) return true;
    if (
      Math.abs(z - layout.bridgeSpec.zCenter) < 16.0 &&
      x >= layout.bridgeSpec.xMin - 10.0 &&
      x <= layout.bridgeSpec.xMax + 10.0
    ) {
      return true;
    }
    for (let i = 0; i < layout.pullOffs.length; i++) {
      const p = layout.pullOffs[i];
      const dx = x - p.x;
      const dz = z - p.z;
      if (
        Math.abs(dx * p.tx + dz * p.tz) <= p.halfLength + pullOffPad &&
        Math.abs(dx * p.ox + dz * p.oz) <= p.depth * 0.55 + pullOffPad
      ) {
        return true;
      }
    }
    return false;
  };

  // --- 1. Signature Swiss Turquoise Lake & Glacial River (`THREE.Water` Real-Time Planar Reflection) ---
  // Use 256x256 mirror RT on touch/iPad devices (4x faster water mirror pass, identical on rippled lake!)
  const isMobileTouch =
    typeof window !== 'undefined' &&
    ((typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) ||
      navigator.maxTouchPoints > 1);
  const waterTexRes = isMobileTouch ? 256 : 512;
  const waterGeo = new THREE.PlaneGeometry(980, 820);
  const water = new Water(waterGeo, {
    textureWidth: waterTexRes,
    textureHeight: waterTexRes,
    waterNormals: mats.waterNormalsTex,
    sunDirection: new THREE.Vector3(0.45, 0.72, 0.42).normalize(),
    sunColor: 0xfff8ea,
    waterColor: 0x078da5,
    distortionScale: 1.25,
    fog: true,
    clipBias: 0.003,
  });
  water.rotation.x = -Math.PI / 2;
  water.position.set(-130, waterLevel, -25);
  water.name = 'OeschinenseeTurquoiseWater';

  const waterMat = water.material as THREE.ShaderMaterial;
  if (waterMat.uniforms?.size) {
    waterMat.uniforms.size.value = 3.6;
  }
  waterMat.fragmentShader = waterMat.fragmentShader
    .replace('float rf0 = 0.02;', 'float rf0 = 0.14;')
    .replace(
      'vec3 scatter = max( 0.0, dot( surfaceNormal, eyeDirection ) ) * waterColor;',
      'vec3 scatter = ( 0.62 + 0.48 * max( 0.0, dot( surfaceNormal, eyeDirection ) ) ) * waterColor;',
    )
    .replace(
      'sunColor * diffuseLight * 0.3 + scatter',
      'sunColor * diffuseLight * 0.035 + scatter',
    );
  waterMat.needsUpdate = true;

  group.add(water);
  disposables.push(waterGeo, waterMat);

  // --- 1b. Landmarks: 120m Glacier Arch Bridge, 185m Illuminated Mountain Tunnel & Swiss Signs ---
  buildGlacierArchBridge(layout, mats, group, disposables);
  const tunnelPointLights = buildSummitMountainTunnel(layout, mats, group, disposables);
  const signCount = buildSwissDirectionalSigns(layout, mats, group, disposables);

  // --- 2. Per-Edge Roadside Steel Guardrails, Posts, Reflective Delineators & Chevron Signs ---
  const railGeo = new THREE.BoxGeometry(0.16, 0.28, 1.0);
  const postGeo = new THREE.BoxGeometry(0.12, 0.94, 0.12);
  const delinGeo = new THREE.BoxGeometry(0.1, 0.96, 0.1);
  const chevGeo = new THREE.BoxGeometry(0.82, 0.82, 0.06);
  disposables.push(railGeo, postGeo, delinGeo, chevGeo);

  const railMats: THREE.Matrix4[] = [];
  const postMats: THREE.Matrix4[] = [];
  const delinMats: THREE.Matrix4[] = [];
  const chevMats: THREE.Matrix4[] = [];

  const tmpMat = new THREE.Matrix4();
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();
  const upVec = new THREE.Vector3(0, 1, 0);
  const zAxis = new THREE.Vector3(0, 0, 1);
  const dirVec = new THREE.Vector3();
  const railLat = halfRoad + 0.46;

  for (const [, edgeList] of layout.edgeSamples) {
    const m = edgeList.length;
    const isLoop = edgeList[0]?.isClosedLoop ?? false;
    const segLimit = isLoop ? m : m - 1;

    for (let i = 0; i < segLimit; i++) {
      const s = edgeList[i];
      const next = edgeList[(i + 1) % m];

      // Bridge & Tunnel have their own dedicated architecture; keep 21m around junctions wide open!
      if (s.isTunnel || next.isTunnel || s.isBridge || next.isBridge) continue;
      if (s.junctionClearance < 21.0 || isNearAnyJunction(s.x, s.z, 21.0)) continue;

      const absCurv = Math.abs(s.curvature);
      const isSharp = absCurv > ALPINE_VALLEY_CONFIG.guardrailCurvatureThreshold;

      const dropL =
        s.y -
        layout.sampleTerrainHeight(
          s.x - s.rx * (halfRoad + 9.5),
          s.z - s.rz * (halfRoad + 9.5),
        );
      const dropR =
        s.y -
        layout.sampleTerrainHeight(
          s.x + s.rx * (halfRoad + 9.5),
          s.z + s.rz * (halfRoad + 9.5),
        );

      // Only install hard steel guardrails on genuine cliff drops (>4.2m) & tight switchback outer curves,
      // leaving meadows, forests, village pastures & scenic pull-off mouths open for Free-Roam!
      const putL = dropL > 4.2 || (s.zone === 'hairpins' && isSharp && s.curvature < 0);
      const putR = dropR > 4.2 || (s.zone === 'hairpins' && isSharp && s.curvature > 0);

      for (const side of [-1, 1] as const) {
        if ((side === -1 && !putL) || (side === 1 && !putR)) continue;
        const p1x = s.x + s.rx * railLat * side;
        const p1z = s.z + s.rz * railLat * side;
        const p2x = next.x + next.rx * railLat * side;
        const p2z = next.z + next.rz * railLat * side;

        // Never block the entrance into a Scenic Gravel Pull-off!
        if (
          layout.findPullOffAt(p1x + s.rx * 2.5 * side, p1z + s.rz * 2.5 * side) ||
          layout.findPullOffAt(p2x + next.rx * 2.5 * side, p2z + next.rz * 2.5 * side)
        ) {
          continue;
        }

        const segLen = Math.hypot(p2x - p1x, next.y - s.y, p2z - p1z);
        if (segLen > 14.0 || segLen < 0.05) continue;

        dirVec.set(p2x - p1x, next.y - s.y, p2z - p1z).normalize();
        tmpPos.set((p1x + p2x) * 0.5, (s.y + next.y) * 0.5 + 0.68, (p1z + p2z) * 0.5);
        tmpQuat.setFromUnitVectors(zAxis, dirVec);
        tmpScale.set(1, 1, segLen + 0.14);
        tmpMat.compose(tmpPos, tmpQuat, tmpScale);
        railMats.push(tmpMat.clone());

        if (i % 2 === 0) {
          tmpPos.set(p1x, s.y + 0.36, p1z);
          tmpQuat.setFromAxisAngle(upVec, s.heading);
          tmpScale.set(1, 1, 1);
          tmpMat.compose(tmpPos, tmpQuat, tmpScale);
          postMats.push(tmpMat.clone());
        }
      }

      if (i % 5 === 0) {
        for (const side of [-1, 1] as const) {
          const dx = s.x + s.rx * (halfRoad + 1.05) * side;
          const dz = s.z + s.rz * (halfRoad + 1.05) * side;
          if (layout.findPullOffAt(dx + s.rx * 2.0 * side, dz + s.rz * 2.0 * side)) continue;
          if (isNearAnyJunction(dx, dz, 19.0)) continue;
          tmpPos.set(dx, s.y + 0.5, dz);
          tmpQuat.setFromAxisAngle(upVec, s.heading);
          tmpScale.set(1, 1, 1);
          tmpMat.compose(tmpPos, tmpQuat, tmpScale);
          delinMats.push(tmpMat.clone());
        }
      }

      if (absCurv > 0.0115 && i % 3 === 0) {
        const outer: 1 | -1 = s.curvature > 0 ? 1 : -1;
        const sx = s.x + s.rx * (halfRoad + 1.55) * outer;
        const sz = s.z + s.rz * (halfRoad + 1.55) * outer;
        if (!layout.findPullOffAt(sx, sz) && !isNearAnyJunction(sx, sz, 19.0)) {
          const faceYaw = Math.atan2(-s.tx, -s.tz) + outer * 0.28;
          tmpPos.set(sx, s.y + 1.5, sz);
          tmpQuat.setFromAxisAngle(upVec, faceYaw);
          tmpScale.set(1, 1, 1);
          tmpMat.compose(tmpPos, tmpQuat, tmpScale);
          chevMats.push(tmpMat.clone());
        }
      }
    }
  }

  // Outer-rim safety guardrail on cliffside Scenic Overlook Pull-offs
  for (const po of layout.pullOffs) {
    if (!po.hasCliffGuardrail) continue;
    const segs = 8;
    const roadEdgeX = po.x - po.ox * (po.depth * 0.5);
    const roadEdgeZ = po.z - po.oz * (po.depth * 0.5);
    for (let k = 0; k < segs; k++) {
      const u0 = (k / segs) * 1.6 - 0.8;
      const u1 = ((k + 1) / segs) * 1.6 - 0.8;
      const d0 = po.depth * (1.0 - Math.pow(Math.abs(u0), 2.4) * 0.45) - 0.35;
      const d1 = po.depth * (1.0 - Math.pow(Math.abs(u1), 2.4) * 0.45) - 0.35;
      const x0 = roadEdgeX + po.tx * (u0 * po.halfLength) + po.ox * d0;
      const z0 = roadEdgeZ + po.tz * (u0 * po.halfLength) + po.oz * d0;
      const x1 = roadEdgeX + po.tx * (u1 * po.halfLength) + po.ox * d1;
      const z1 = roadEdgeZ + po.tz * (u1 * po.halfLength) + po.oz * d1;
      const segLen = Math.hypot(x1 - x0, z1 - z0);
      dirVec.set(x1 - x0, 0, z1 - z0).normalize();
      tmpPos.set((x0 + x1) * 0.5, po.y + 0.68, (z0 + z1) * 0.5);
      tmpQuat.setFromUnitVectors(zAxis, dirVec);
      tmpScale.set(1, 1, segLen + 0.12);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      railMats.push(tmpMat.clone());

      tmpPos.set(x0, po.y + 0.36, z0);
      tmpQuat.identity();
      tmpScale.set(1, 1, 1);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      postMats.push(tmpMat.clone());
    }
  }

  const mountMatrixBatch = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    list: THREE.Matrix4[],
    castShadow = false,
  ): THREE.InstancedMesh | null => {
    if (list.length === 0) return null;
    const inst = new THREE.InstancedMesh(geo, mat, list.length);
    for (let i = 0; i < list.length; i++) inst.setMatrixAt(i, list[i]);
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = castShadow;
    inst.receiveShadow = true;
    group.add(inst);
    disposables.push(inst);
    return inst;
  };

  let isDisposed = false;
  const abortCtrl = new AbortController();
  const activeAssetGroups: InstancedAssetGroup[] = [];

  const retireFallbackMeshes = (meshes: ReadonlyArray<THREE.InstancedMesh | null>): void => {
    for (const m of meshes) {
      if (!m) continue;
      group.remove(m);
      m.dispose();
    }
  };

  mountMatrixBatch(railGeo, mats.railMat, railMats, true);
  mountMatrixBatch(postGeo, mats.postMat, postMats, false);
  mountMatrixBatch(delinGeo, mats.delineatorMat, delinMats, false);
  mountMatrixBatch(chevGeo, mats.chevronMat, chevMats, true);

  // --- 3. Swiss Chalet Village Cluster (32 Detailed Multi-Part Chalets along Village Loop & Meadows) ---
  const rand = mulberry32(20261220);
  const chalets: Array<{
    x: number;
    y: number;
    z: number;
    yaw: number;
    scale: number;
    roofColor: number;
    glbShade: number;
  }> = [];
  const roofPalette = [0x363230, 0x4b382d, 0x6b3e2b, 0x2e2d2f, 0x5c3a28];

  for (
    let attempt = 0;
    attempt < 2600 && chalets.length < ALPINE_VALLEY_CONFIG.chaletCountTarget;
    attempt++
  ) {
    const x = 160 + rand() * 760;
    const z = -230 + rand() * 680;
    if (layout.getWaterDepth(x, z) > -14) continue;
    if (isBlockedByStructure(x, z, 15.0)) continue;
    if (isNearAnyJunction(x, z, 26.0)) continue;

    const roadHit = layout.findClosestRoad(x, z);
    const roadDist = roadHit ? roadHit.distXZ : 999;
    if (roadDist < halfRoad + 14.0 || roadDist > 160) continue;

    const y = layout.sampleTerrainHeight(x, z);
    if (y < waterLevel + 2.8 || y > 96) continue;

    const norm = layout.sampleTerrainNormal(x, z);
    if (norm.ny < 0.87) continue;

    if (chalets.some((c) => Math.hypot(c.x - x, c.z - z) < 28)) continue;

    const toLakeYaw = Math.atan2(-92 - x, 84 - z) + (rand() - 0.5) * 0.45;
    chalets.push({
      x,
      y,
      z,
      yaw: toLakeYaw,
      scale: 0.88 + rand() * 0.28,
      roofColor: roofPalette[chalets.length % roofPalette.length],
      glbShade: 0.90 + (chalets.length % 5) * 0.04,
    });
  }

  const chaletGeos = createSwissChaletGeometries();
  disposables.push(
    chaletGeos.stoneGeo,
    chaletGeos.timberGeo,
    chaletGeos.roofGeo,
    chaletGeos.windowGeo,
  );

  const fallbackChaletMeshes: THREE.InstancedMesh[] = [];
  const chaletAMatrices: THREE.Matrix4[] = [];
  const chaletAColors: THREE.Color[] = [];
  const chaletBMatrices: THREE.Matrix4[] = [];
  const chaletBColors: THREE.Color[] = [];

  if (chalets.length > 0) {
    const stoneInst = new THREE.InstancedMesh(
      chaletGeos.stoneGeo,
      mats.chaletStoneMat,
      chalets.length,
    );
    const timberInst = new THREE.InstancedMesh(
      chaletGeos.timberGeo,
      mats.chaletTimberMat,
      chalets.length,
    );
    const roofInst = new THREE.InstancedMesh(
      chaletGeos.roofGeo,
      mats.chaletRoofMat,
      chalets.length,
    );
    const winInst = new THREE.InstancedMesh(
      chaletGeos.windowGeo,
      mats.chaletWindowMat,
      chalets.length,
    );

    const dummy = new THREE.Object3D();
    const cTmp = new THREE.Color();
    for (let i = 0; i < chalets.length; i++) {
      const c = chalets[i];
      dummy.position.set(c.x, c.y, c.z);
      dummy.rotation.set(0, c.yaw, 0);
      dummy.scale.setScalar(c.scale);
      dummy.updateMatrix();

      stoneInst.setMatrixAt(i, dummy.matrix);
      timberInst.setMatrixAt(i, dummy.matrix);
      roofInst.setMatrixAt(i, dummy.matrix);
      winInst.setMatrixAt(i, dummy.matrix);

      cTmp.setHex(c.roofColor);
      roofInst.setColorAt(i, cTmp);

      const shadeColor = new THREE.Color().setScalar(c.glbShade);
      if (i % 2 === 0) {
        chaletAMatrices.push(dummy.matrix.clone());
        chaletAColors.push(shadeColor);
      } else {
        chaletBMatrices.push(dummy.matrix.clone());
        chaletBColors.push(shadeColor);
      }
    }

    for (const inst of [stoneInst, timberInst, roofInst, winInst]) {
      inst.instanceMatrix.needsUpdate = true;
      inst.castShadow = true;
      inst.receiveShadow = true;
      group.add(inst);
      disposables.push(inst);
      fallbackChaletMeshes.push(inst);
    }
    if (roofInst.instanceColor) roofInst.instanceColor.needsUpdate = true;
  }

  // Wooden Alpine Pasture Fences along Village & Meadow roadsides (skipping junctions & pull-offs!)
  const fenceGeo = createPastureFenceSegmentGeometry();
  disposables.push(fenceGeo);
  const fenceMats: THREE.Matrix4[] = [];

  for (const [, edgeList] of layout.edgeSamples) {
    for (let i = 0; i < edgeList.length; i += 2) {
      const s = edgeList[i];
      if (s.isBridge || s.isTunnel || s.junctionClearance < 22.0) continue;
      if (s.zone !== 'village' && !(s.zone === 'lakeshore' && s.x > -120)) continue;

      for (const side of [-1, 1] as const) {
        const runNoise = fbm2D(s.x * 0.012 + side * 3.1, s.z * 0.012, 2);
        if (runNoise < 0.49) continue;

        const fx = s.x + s.rx * (halfRoad + 6.2) * side;
        const fz = s.z + s.rz * (halfRoad + 6.2) * side;
        if (layout.getWaterDepth(fx, fz) > -4) continue;
        if (isBlockedByStructure(fx, fz, 5.0) || isNearAnyJunction(fx, fz, 22.0)) continue;
        const nearHit = layout.findClosestRoad(fx, fz);
        if (nearHit && nearHit.distXZ < halfRoad + 5.6) continue;

        const fy = layout.sampleTerrainHeight(fx, fz);
        const fn = layout.sampleTerrainNormal(fx, fz);
        if (fn.ny < 0.86) continue;
        if (chalets.some((c) => Math.hypot(c.x - fx, c.z - fz) < 12)) continue;

        tmpPos.set(fx, fy, fz);
        tmpQuat.setFromAxisAngle(upVec, s.heading + Math.PI * 0.5);
        tmpScale.set(1, 1, 1);
        tmpMat.compose(tmpPos, tmpQuat, tmpScale);
        fenceMats.push(tmpMat.clone());
      }
    }
  }
  const fallbackFenceInst = mountMatrixBatch(fenceGeo, mats.fenceWoodMat, fenceMats, true);

  // --- 4. Dense Realistic Norway Spruce Forest (4,200 Multi-Tiered Alpha-Cutout Trees, Zero Road Obstruction!) ---
  type PineEntry = {
    x: number;
    y: number;
    z: number;
    yaw: number;
    scale: number;
    color: THREE.Color;
    glbTint: THREE.Color;
    nearRoad: boolean;
  };
  const pines: PineEntry[] = [];
  const deepPine = new THREE.Color(0x3f6b36);
  const darkSpruce = new THREE.Color(0x528244);
  const midSpruce = new THREE.Color(0x6da352);
  const oliveSpruce = new THREE.Color(0x7fa846);
  const sunnySpruce = new THREE.Color(0x94be5a);

  const pushPine = (x: number, z: number, scaleMin: number, scaleMax: number): boolean => {
    if (layout.getWaterDepth(x, z) > -2.4) return false;
    if (isBlockedByStructure(x, z, 6.5)) return false;
    if (isNearAnyJunction(x, z, 19.5)) return false;

    const roadHit = layout.findClosestRoad(x, z);
    const roadDist = roadHit ? roadHit.distXZ : 999;
    // Strict clearance across ALL 6 routes so foliage/trunks NEVER clip into any lane!
    if (roadDist < halfRoad + 5.8) return false;
    if (chalets.some((c) => Math.hypot(c.x - x, c.z - z) < 12.0)) return false;

    const y = layout.sampleTerrainHeight(x, z);
    if (y < waterLevel + 1.1 || y > 232) return false;

    const norm = layout.sampleTerrainNormal(x, z);
    if (norm.ny < 0.77) return false;

    const scale = lerp(scaleMin, scaleMax, Math.pow(rand(), 0.85));
    // Rich per-instance hue + brightness variation eliminates cloned plastic forest look!
    const tintMix = rand();
    const valRand = rand();
    const col =
      tintMix < 0.25
        ? deepPine.clone().lerp(darkSpruce, tintMix / 0.25)
        : tintMix < 0.58
          ? darkSpruce.clone().lerp(midSpruce, (tintMix - 0.25) / 0.33)
          : tintMix < 0.82
            ? midSpruce.clone().lerp(oliveSpruce, (tintMix - 0.58) / 0.24)
            : oliveSpruce.clone().lerp(sunnySpruce, (tintMix - 0.82) / 0.18);
    col.multiplyScalar(0.84 + valRand * 0.30);

    // Subtle white-centered albedo multiplier for textured PBR GLB spruces (preserves true bark & needle maps!)
    const glbBrightness = 0.86 + valRand * 0.26;
    const glbTint = new THREE.Color(
      glbBrightness * lerp(0.93, 1.05, tintMix),
      glbBrightness * lerp(0.96, 1.07, tintMix),
      glbBrightness * lerp(1.02, 0.92, tintMix),
    );

    pines.push({
      x,
      y: y - 0.25,
      z,
      yaw: rand() * Math.PI * 2,
      scale,
      color: col,
      glbTint,
      nearRoad: roadDist < 58,
    });
    return true;
  };

  // Signature Oeschinensee Peninsula Twin Pines
  pushPine(11, 198, 1.35, 1.5);
  pushPine(27, 202, 1.25, 1.45);

  // Pass A: Rich roadside, deep-forest route & lakeshore framing groves (~1,800 trees)
  for (let attempt = 0; attempt < 14000 && pines.length < 1800; attempt++) {
    const s = samples[Math.floor(rand() * n)];
    if (s.isTunnel) continue;
    const side = rand() < 0.5 ? -1 : 1;
    const maxOffset = s.zone === 'forest' ? 105 : 88;
    const lat = side * (halfRoad + 6.4 + Math.pow(rand(), 0.82) * maxOffset);
    const wx = s.x + s.rx * lat;
    const wz = s.z + s.rz * lat;
    const grove = fbm2D(wx * 0.011 + 4.2, wz * 0.011 - 2.9, 3);
    if (s.zone === 'village' && grove < 0.54) continue;
    if (s.zone !== 'forest' && grove < 0.36 && rand() > 0.22) continue;
    pushPine(wx, wz, 0.74, 2.18);
  }

  // Pass B: Broad dense alpine forest blankets across valley & mountain flanks (~4,200 total!)
  for (
    let attempt = 0;
    attempt < 28000 && pines.length < ALPINE_VALLEY_CONFIG.pineCountTarget;
    attempt++
  ) {
    const wx = (rand() - 0.5) * 2450;
    const wz = (rand() - 0.5) * 2450;
    const grove = fbm2D(wx * 0.0068 - 7.1, wz * 0.0068 + 3.4, 3);
    if (grove < 0.4) continue;
    pushPine(wx, wz, 0.75, 2.25);
  }

  const mountPineBatch = (
    batch: PineEntry[],
    castShadows: boolean,
  ): {
    fallbackMeshes: THREE.InstancedMesh[];
    matrices: THREE.Matrix4[];
    glbTints: THREE.Color[];
  } => {
    if (batch.length === 0) {
      return { fallbackMeshes: [], matrices: [], glbTints: [] };
    }
    const trunkInst = new THREE.InstancedMesh(mats.pineTrunkGeo, mats.pineTrunkMat, batch.length);
    const foliageInst = new THREE.InstancedMesh(
      mats.pineFoliageGeo,
      mats.pineFoliageMat,
      batch.length,
    );
    trunkInst.castShadow = castShadows;
    trunkInst.receiveShadow = true;
    foliageInst.castShadow = castShadows;
    foliageInst.receiveShadow = true;

    const matrices: THREE.Matrix4[] = [];
    const glbTints: THREE.Color[] = [];
    const dummy = new THREE.Object3D();
    for (let i = 0; i < batch.length; i++) {
      const p = batch[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);
      foliageInst.setMatrixAt(i, dummy.matrix);
      foliageInst.setColorAt(i, p.color);
      matrices.push(dummy.matrix.clone());
      glbTints.push(p.glbTint);
    }

    trunkInst.instanceMatrix.needsUpdate = true;
    foliageInst.instanceMatrix.needsUpdate = true;
    if (foliageInst.instanceColor) foliageInst.instanceColor.needsUpdate = true;
    group.add(trunkInst, foliageInst);
    disposables.push(trunkInst, foliageInst);
    return { fallbackMeshes: [trunkInst, foliageInst], matrices, glbTints };
  };

  const nearPineMounted = mountPineBatch(
    pines.filter((p) => p.nearRoad),
    true,
  );
  // Far background mountain pines skip shadow pass (~60% fewer alphaTest shadow triangles!)
  const farPineMounted = mountPineBatch(
    pines.filter((p) => !p.nearRoad),
    false,
  );

  // --- 5. Shoreline, Glacial Riverbank & Cliffside Granite Boulders (~940 instances, Zero Road Obstruction!) ---
  const boulders: Array<{
    x: number;
    y: number;
    z: number;
    yaw: number;
    sx: number;
    sy: number;
    sz: number;
    shade: number;
  }> = [];

  for (let i = 0; i < 420; i++) {
    const t = rand();
    const z = lerp(-362, -45, t);
    const meander = Math.sin(t * Math.PI * 2.1) * 32;
    const cx = lerp(-248, -142, t) + meander;
    const side = rand() < 0.5 ? -1 : 1;
    const bankOffset = lerp(11, 23, t) + (rand() - 0.3) * 7.5;
    const x = cx + side * bankOffset;
    if (isBlockedByStructure(x, z, 4.0)) continue;
    const roadHit = layout.findClosestRoad(x, z);
    if (roadHit && roadHit.distXZ < halfRoad + 4.8) continue;

    const y = layout.sampleTerrainHeight(x, z);
    const sc = 0.55 + Math.pow(rand(), 1.4) * 2.1;
    boulders.push({
      x,
      y: y - sc * 0.22,
      z,
      yaw: rand() * Math.PI * 2,
      sx: sc * (0.9 + rand() * 0.4),
      sy: sc * (0.55 + rand() * 0.35),
      sz: sc * (0.85 + rand() * 0.35),
      shade: 0.72 + rand() * 0.42,
    });
  }

  for (let attempt = 0; attempt < 4200 && boulders.length < 940; attempt++) {
    const useLake = attempt < 1500;
    let wx = 0;
    let wz = 0;
    if (useLake) {
      const ang = rand() * Math.PI * 2;
      const r = 155 + rand() * 165;
      wx = -92 + Math.cos(ang) * r * 1.15;
      wz = 84 + Math.sin(ang) * r * 0.78;
      const wd = layout.getWaterDepth(wx, wz);
      if (wd < -8 || wd > 1.6) continue;
    } else {
      const s = samples[Math.floor(rand() * n)];
      if (s.isTunnel || s.isBridge) continue;
      const side = rand() < 0.5 ? -1 : 1;
      const lat = side * (halfRoad + 5.2 + Math.pow(rand(), 1.3) * 58);
      wx = s.x + s.rx * lat;
      wz = s.z + s.rz * lat;
    }

    if (isBlockedByStructure(wx, wz, 5.0) || isNearAnyJunction(wx, wz, 19.0)) continue;
    const roadHit = layout.findClosestRoad(wx, wz);
    if (roadHit && roadHit.distXZ < halfRoad + 4.8) continue;

    const wy = layout.sampleTerrainHeight(wx, wz);
    const sc = 0.6 + Math.pow(rand(), 1.5) * 2.8;
    boulders.push({
      x: wx,
      y: wy - sc * 0.28,
      z: wz,
      yaw: rand() * Math.PI * 2,
      sx: sc * (0.9 + rand() * 0.4),
      sy: sc * (0.6 + rand() * 0.4),
      sz: sc * (0.85 + rand() * 0.4),
      shade: 0.68 + rand() * 0.45,
    });
  }

  let fallbackRockInst: THREE.InstancedMesh | null = null;
  const boulderAMatrices: THREE.Matrix4[] = [];
  const boulderAColors: THREE.Color[] = [];
  const boulderBMatrices: THREE.Matrix4[] = [];
  const boulderBColors: THREE.Color[] = [];

  if (boulders.length > 0) {
    const rockInst = new THREE.InstancedMesh(mats.rockGeo, mats.rockMat, boulders.length);
    rockInst.castShadow = false;
    rockInst.receiveShadow = true;
    rockInst.layers.set(1);
    const dummy = new THREE.Object3D();
    const cTmp = new THREE.Color();

    for (let i = 0; i < boulders.length; i++) {
      const b = boulders[i];
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(b.yaw * 0.25, b.yaw, b.yaw * 0.18);
      dummy.scale.set(b.sx, b.sy, b.sz);
      dummy.updateMatrix();
      rockInst.setMatrixAt(i, dummy.matrix);
      cTmp.setScalar(b.shade);
      rockInst.setColorAt(i, cTmp);

      if (i % 2 === 0) {
        boulderAMatrices.push(dummy.matrix.clone());
        boulderAColors.push(cTmp.clone());
      } else {
        boulderBMatrices.push(dummy.matrix.clone());
        boulderBColors.push(cTmp.clone());
      }
    }
    rockInst.instanceMatrix.needsUpdate = true;
    if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
    group.add(rockInst);
    disposables.push(rockInst);
    fallbackRockInst = rockInst;
  }

  // --- Phase 1 Async High-Quality Draco GLB Instancing Stream (100% Graceful Procedural Fallback!) ---
  const baseGlbOpts: LoadNormalizedGlbOptions = {
    keepRealScale: true,
    preservePivotY: false,
    maxTextureAnisotropy: 8,
    signal: abortCtrl.signal,
    isDisposed: () => isDisposed,
  };

  const spruceGlbOpts: LoadNormalizedGlbOptions = {
    ...baseGlbOpts,
    materialOverride: ({ partName, meshName, materialName }, litMat, sliceGeo) => {
      if (!(litMat instanceof THREE.MeshStandardMaterial)) return litMat;
      const isFoliage = /foliage|branch|leaf|needle|atlas/i.test(
        `${partName} ${meshName} ${materialName}`,
      );
      if (isFoliage) {
        litMat.alphaTest = 0.42;
        litMat.transparent = false;
        litMat.depthWrite = true;
        litMat.side = THREE.DoubleSide;
        litMat.roughness = Math.max(litMat.roughness, 0.78);
        litMat.metalness = Math.min(litMat.metalness, 0.04);
        litMat.envMapIntensity = 0.54;
        const minY = sliceGeo.boundingBox?.min.y ?? 0.6;
        const maxY = sliceGeo.boundingBox?.max.y ?? 12.2;
        mats.applyFoliageShader(litMat, { minY, maxY });
      } else {
        litMat.roughness = 0.92;
        litMat.metalness = 0.02;
        litMat.envMapIntensity = 0.38;
      }
      return litMat;
    },
  };

  // P1a. Near-Road Realistic Norway Spruce (casts crisp alpha-cutout shadows)
  if (nearPineMounted.matrices.length > 0) {
    void loadNormalizedGlbParts(ALPINE_MODEL_PATHS.spruceHero, 'unitHeight', spruceGlbOpts).then(
      (parts) => {
        if (!parts || parts.length === 0) return;
        if (isDisposed) {
          disposeNormalizedGlbParts(parts);
          return;
        }
        const heroGroup = buildInstancedAssetGroup(
          'AlpineSpruceHeroNear',
          parts,
          nearPineMounted.matrices,
          {
            castShadow: true,
            receiveShadow: true,
            colors: nearPineMounted.glbTints,
          },
        );
        group.add(heroGroup.group);
        activeAssetGroups.push(heroGroup);
        retireFallbackMeshes(nearPineMounted.fallbackMeshes);
      },
    );
  }

  // P1b. Far Mountain Background LOD Conifer (1 Draw Call, skips shadow map pass for iPad 60 FPS!)
  if (farPineMounted.matrices.length > 0) {
    void loadNormalizedGlbParts(ALPINE_MODEL_PATHS.spruceFar, 'unitHeight', spruceGlbOpts).then(
      (parts) => {
        if (!parts || parts.length === 0) return;
        if (isDisposed) {
          disposeNormalizedGlbParts(parts);
          return;
        }
        const farGroup = buildInstancedAssetGroup(
          'AlpineSpruceFarLod',
          parts,
          farPineMounted.matrices,
          {
            castShadow: false,
            receiveShadow: true,
            colors: farPineMounted.glbTints,
          },
        );
        group.add(farGroup.group);
        activeAssetGroups.push(farGroup);
        retireFallbackMeshes(farPineMounted.fallbackMeshes);
      },
    );
  }

  // P2. Bernese Oberland Swiss Chalets A & B (preservePivotY: true keeps -3.05m stone plinth anchored in slopes!)
  if (chaletAMatrices.length > 0 || chaletBMatrices.length > 0) {
    const chaletOpts: LoadNormalizedGlbOptions = {
      ...baseGlbOpts,
      preservePivotY: true,
    };
    void Promise.all([
      chaletAMatrices.length > 0
        ? loadNormalizedGlbParts(ALPINE_MODEL_PATHS.chaletA, 'unitBox', chaletOpts)
        : Promise.resolve(null),
      chaletBMatrices.length > 0
        ? loadNormalizedGlbParts(ALPINE_MODEL_PATHS.chaletB, 'unitBox', chaletOpts)
        : Promise.resolve(null),
    ]).then(([partsA, partsB]) => {
      const aReady = chaletAMatrices.length === 0 || (partsA !== null && partsA.length > 0);
      const bReady = chaletBMatrices.length === 0 || (partsB !== null && partsB.length > 0);
      if (isDisposed || !aReady || !bReady) {
        if (partsA) disposeNormalizedGlbParts(partsA);
        if (partsB) disposeNormalizedGlbParts(partsB);
        return;
      }
      if (partsA && chaletAMatrices.length > 0) {
        const grpA = buildInstancedAssetGroup('AlpineSwissChaletA', partsA, chaletAMatrices, {
          castShadow: true,
          receiveShadow: true,
          colors: chaletAColors,
        });
        group.add(grpA.group);
        activeAssetGroups.push(grpA);
      }
      if (partsB && chaletBMatrices.length > 0) {
        const grpB = buildInstancedAssetGroup('AlpineSwissChaletB', partsB, chaletBMatrices, {
          castShadow: true,
          receiveShadow: true,
          colors: chaletBColors,
        });
        group.add(grpB.group);
        activeAssetGroups.push(grpB);
      }
      retireFallbackMeshes(fallbackChaletMeshes);
    });
  }

  // P3. CC0 Photogrammetry Granite Boulders A & B (layer 1 skips planar water mirror pass!)
  if (boulderAMatrices.length > 0 || boulderBMatrices.length > 0) {
    void Promise.all([
      boulderAMatrices.length > 0
        ? loadNormalizedGlbParts(ALPINE_MODEL_PATHS.boulderA, 'unitBox', baseGlbOpts)
        : Promise.resolve(null),
      boulderBMatrices.length > 0
        ? loadNormalizedGlbParts(ALPINE_MODEL_PATHS.boulderB, 'unitBox', baseGlbOpts)
        : Promise.resolve(null),
    ]).then(([partsA, partsB]) => {
      const aReady = boulderAMatrices.length === 0 || (partsA !== null && partsA.length > 0);
      const bReady = boulderBMatrices.length === 0 || (partsB !== null && partsB.length > 0);
      if (isDisposed || !aReady || !bReady) {
        if (partsA) disposeNormalizedGlbParts(partsA);
        if (partsB) disposeNormalizedGlbParts(partsB);
        return;
      }
      if (partsA && boulderAMatrices.length > 0) {
        const grpA = buildInstancedAssetGroup('AlpineGraniteBoulderA', partsA, boulderAMatrices, {
          castShadow: false,
          receiveShadow: true,
          layer: 1,
          colors: boulderAColors,
        });
        group.add(grpA.group);
        activeAssetGroups.push(grpA);
      }
      if (partsB && boulderBMatrices.length > 0) {
        const grpB = buildInstancedAssetGroup('AlpineGraniteBoulderB', partsB, boulderBMatrices, {
          castShadow: false,
          receiveShadow: true,
          layer: 1,
          colors: boulderBColors,
        });
        group.add(grpB.group);
        activeAssetGroups.push(grpB);
      }
      retireFallbackMeshes([fallbackRockInst]);
    });
  }

  // P4. Modular Weathered Alpine Wooden Pasture Fences (2 Draw Calls across entire valley!)
  if (fenceMats.length > 0) {
    void loadNormalizedGlbParts(ALPINE_MODEL_PATHS.fenceSegment, 'unitBox', baseGlbOpts).then(
      (parts) => {
        if (!parts || parts.length === 0) return;
        if (isDisposed) {
          disposeNormalizedGlbParts(parts);
          return;
        }
        const fenceGroup = buildInstancedAssetGroup('AlpinePastureFences', parts, fenceMats, {
          castShadow: true,
          receiveShadow: true,
        });
        group.add(fenceGroup.group);
        activeAssetGroups.push(fenceGroup);
        retireFallbackMeshes([fallbackFenceInst]);
      },
    );
  }

  // --- 6. 3D Wind-Swaying Roadside Grass (15,500 Tufts) & Alpine Wildflowers (3,400 Clusters) ---
  const buildFoliageBand = (
    targetCount: number,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    isFlower: boolean,
  ): number => {
    const dummy = new THREE.Object3D();
    const cTmp = new THREE.Color();
    const matrices: THREE.Matrix4[] = [];
    const tints: THREE.Color[] = [];

    const maxTries = targetCount * 3;
    for (let t = 0; t < maxTries && matrices.length < targetCount; t++) {
      const s = samples[Math.floor(rand() * n)];
      if (s.isTunnel || s.isBridge) continue;
      const side = rand() < 0.5 ? -1 : 1;
      const lat = side * (halfRoad + 1.25 + Math.pow(rand(), 1.55) * 56);
      const wx = s.x + s.rx * lat + (rand() - 0.5) * 3.5;
      const wz = s.z + s.rz * lat + (rand() - 0.5) * 3.5;

      if (layout.getWaterDepth(wx, wz) > -2.4) continue;
      if (isBlockedByStructure(wx, wz, 2.0)) continue;
      if (isNearAnyJunction(wx, wz, 16.5)) continue;
      const nearHit = layout.findClosestRoad(wx, wz);
      if (nearHit && nearHit.distXZ < halfRoad + 1.2) continue;

      const wy = layout.sampleTerrainHeight(wx, wz);
      if (wy < waterLevel + 1.4 || wy > 188) continue;

      const wn = layout.sampleTerrainNormal(wx, wz);
      if (wn.ny < 0.885) continue;

      if (isFlower) {
        const patch = fbm2D(wx * 0.035 + 9.4, wz * 0.035 - 4.1, 2);
        if (patch < 0.46) continue;
      }

      const sc = isFlower ? 0.78 + rand() * 0.62 : 0.75 + rand() * 0.85;
      dummy.position.set(wx, wy - 0.03, wz);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.set(sc, sc * (0.82 + rand() * 0.45), sc);
      dummy.updateMatrix();
      matrices.push(dummy.matrix.clone());

      const warm = rand();
      if (isFlower) {
        cTmp.setRGB(0.92 + warm * 0.1, 0.94 + warm * 0.08, 0.9 + warm * 0.1);
      } else {
        cTmp.setRGB(0.76 + warm * 0.28, 0.88 + warm * 0.2, 0.68 + warm * 0.2);
      }
      tints.push(cTmp.clone());
    }

    if (matrices.length > 0) {
      const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
      inst.castShadow = false;
      inst.receiveShadow = true;
      inst.layers.set(1);
      for (let i = 0; i < matrices.length; i++) {
        inst.setMatrixAt(i, matrices[i]);
        inst.setColorAt(i, tints[i]);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      group.add(inst);
      disposables.push(inst);
    }

    return matrices.length;
  };

  const grassCount = buildFoliageBand(
    ALPINE_VALLEY_CONFIG.grassTuftCountTarget,
    mats.grassTuftGeo,
    mats.grassTuftMat,
    false,
  );
  const flowerCount = buildFoliageBand(
    ALPINE_VALLEY_CONFIG.wildflowerCountTarget,
    mats.wildflowerGeo,
    mats.wildflowerMat,
    true,
  );

  return {
    group,
    water,
    stats: {
      pines: pines.length,
      grassTufts: grassCount,
      wildflowers: flowerCount,
      chalets: chalets.length,
      boulders: boulders.length,
      signs: signCount,
    },
    updateWater: (
      dt: number,
      sunDir: THREE.Vector3,
      sunColorHex?: number,
      nightGlowFactor = 0,
      cameraPos?: THREE.Vector3,
    ) => {
      const u = (water.material as THREE.ShaderMaterial).uniforms;
      if (u.time) {
        u.time.value += dt * 0.48;
      }
      if (u.sunDirection) {
        (u.sunDirection.value as THREE.Vector3).copy(sunDir).normalize();
      }
      if (sunColorHex !== undefined && u.sunColor) {
        (u.sunColor.value as THREE.Color).setHex(sunColorHex);
      }

      // Distance-cull tunnel PointLights when camera is > 240m away (zero global shader overhead!)
      const tun = layout.tunnelSpec;
      const tunCenterX = (tun.xMin + tun.xMax) * 0.5;
      const tunCenterY = (tun.westPortalY + tun.eastPortalY) * 0.5;
      let lightsNear = false;
      if (cameraPos) {
        const dx = cameraPos.x - tunCenterX;
        const dy = cameraPos.y - tunCenterY;
        const dz = cameraPos.z - tun.zCenter;
        lightsNear = dx * dx + dy * dy + dz * dz <= 240 * 240;
      }

      // Boost warm sodium-amber tunnel illumination dynamically during sunset/twilight
      // Keep lights visible and modulate intensity to 0 when far away to avoid NUM_POINT_LIGHTS shader recompile stalls on iPad!
      const lightBoost = 1.0 + nightGlowFactor * 0.55;
      mats.tunnelLightMat.emissiveIntensity = 3.2 * lightBoost;
      for (let i = 0; i < tunnelPointLights.length; i++) {
        const pl = tunnelPointLights[i];
        pl.visible = true;
        pl.intensity = lightsNear ? 38 * lightBoost : 0;
      }
    },
    dispose: () => {
      isDisposed = true;
      abortCtrl.abort();
      for (const ag of activeAssetGroups) {
        ag.dispose();
      }
      for (const pl of tunnelPointLights) {
        parentDisposeLight(pl);
      }
      const mirrorTex = (water.material as THREE.ShaderMaterial).uniforms?.mirrorSampler?.value as
        | (THREE.Texture & { renderTarget?: THREE.WebGLRenderTarget })
        | undefined;
      if (mirrorTex?.renderTarget) {
        mirrorTex.renderTarget.dispose();
      } else {
        mirrorTex?.dispose();
      }
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}

function parentDisposeLight(light: THREE.PointLight): void {
  light.dispose();
}
