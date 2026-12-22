import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface BuiltLandmark {
  group: THREE.Group;
  dispose: () => void;
}

const ROUNDABOUT_GLB_PATH = '/assets/models/env/bangsaen-roundabout.glb';

/**
 * Loads the Blender-authored 360-degree Bangsaen Roundabout Landmark `.glb`
 * (`public/assets/models/env/bangsaen-roundabout.glb`) at the exact OSM roundabout center,
 * falling back gracefully to a lightweight procedural monument if the `.glb` is absent.
 */
export function mountBangsaenRoundaboutLandmark(
  centerX: number,
  centerZ: number,
  facingAngleRad: number,
): BuiltLandmark {
  const root = new THREE.Group();
  root.name = 'BangsaenRoundaboutLandmark';
  root.position.set(centerX, 0, centerZ);
  root.rotation.y = facingAngleRad;

  let activeContent: THREE.Object3D | null = null;
  let fallbackCleanup: (() => void) | null = null;
  let disposed = false;

  const disposeTree = (obj: THREE.Object3D): void => {
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    const texs = new Set<THREE.Texture>();

    obj.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        geos.add(child.geometry);
        const list = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of list) {
          if (!m) continue;
          mats.add(m);
          for (const v of Object.values(m)) {
            if (v instanceof THREE.Texture) texs.add(v);
          }
        }
      }
    });

    for (const t of texs) t.dispose();
    for (const m of mats) m.dispose();
    for (const g of geos) g.dispose();
  };

  const mountFallback = (): void => {
    if (disposed || activeContent) return;
    const built = buildBangsaenRoundaboutLandmark(0, 0, 0);
    activeContent = built.group;
    fallbackCleanup = built.dispose;
    root.add(built.group);
  };

  // Load Blender-sculpted hero .glb asynchronously
  void (async () => {
    try {
      const response = await fetch(ROUNDABOUT_GLB_PATH);
      if (!response.ok) {
        mountFallback();
        return;
      }
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('text/html') || contentType.includes('application/json')) {
        mountFallback();
        return;
      }
      const arrayBuffer = await response.arrayBuffer();
      if (disposed) return;
      if (arrayBuffer.byteLength < 12) {
        mountFallback();
        return;
      }

      const loader = new GLTFLoader();
      const gltf = await loader.parseAsync(arrayBuffer, '');
      if (disposed) {
        disposeTree(gltf.scene);
        return;
      }

      const model = gltf.scene;
      model.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.castShadow = true;
          child.receiveShadow = true;
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (const m of mats) {
            if (m instanceof THREE.MeshStandardMaterial && m.name === 'Mat_Uplight') {
              m.toneMapped = false;
            }
          }
        }
      });

      activeContent = model;
      root.add(model);
    } catch {
      mountFallback();
    }
  })();

  const dispose = (): void => {
    disposed = true;
    if (fallbackCleanup) {
      if (activeContent) root.remove(activeContent);
      fallbackCleanup();
      fallbackCleanup = null;
      activeContent = null;
    } else if (activeContent) {
      root.remove(activeContent);
      disposeTree(activeContent);
      activeContent = null;
    }
    root.clear();
  };

  return { group: root, dispose };
}

/**
 * Fallback procedural Bangsaen Roundabout Landmark used only if `bangsaen-roundabout.glb` is missing.
 */
export function buildBangsaenRoundaboutLandmark(
  centerX: number,
  centerZ: number,
  facingAngleRad: number,
): BuiltLandmark {
  const group = new THREE.Group();
  group.name = 'BangsaenRoundaboutLandmark';
  group.position.set(centerX, 0, centerZ);
  group.rotation.y = facingAngleRad;

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // Shared PBR materials
  const whiteStoneMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xefede6,
      roughness: 0.58,
      metalness: 0.05,
    }),
  );
  const goldTrimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xdca935,
      emissive: 0x5c3e08,
      emissiveIntensity: 0.35,
      roughness: 0.28,
      metalness: 0.78,
    }),
  );
  const blackGraniteMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x16191e,
      roughness: 0.32,
      metalness: 0.22,
    }),
  );
  const brickTopMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x7b3c31,
      roughness: 0.82,
      metalness: 0.04,
    }),
  );
  const darkRiserMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x2c2828,
      roughness: 0.85,
      metalness: 0.05,
    }),
  );
  const grassApronMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x4b6a38,
      roughness: 0.9,
      metalness: 0.0,
    }),
  );
  const hedgeDarkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x355329,
      roughness: 0.88,
      metalness: 0.0,
    }),
  );
  const hedgeLightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x486d35,
      roughness: 0.85,
      metalness: 0.0,
    }),
  );

  // 1. Outer Black & White Striped Curb Ring (radius = 13.3 m)
  const curbTex = createCurbStripeTexture();
  textures.push(curbTex);
  const curbSideMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: curbTex,
      roughness: 0.75,
      metalness: 0.04,
    }),
  );
  const outerCurbGeo = trackGeo(new THREE.CylinderGeometry(13.3, 13.5, 0.36, 48, 1, true));
  const outerCurbMesh = new THREE.Mesh(outerCurbGeo, curbSideMat);
  outerCurbMesh.position.y = 0.18;
  outerCurbMesh.receiveShadow = true;
  group.add(outerCurbMesh);

  // Top cap of roundabout island apron (subtle concrete/lawn terrace)
  const islandCapGeo = trackGeo(new THREE.CylinderGeometry(13.3, 13.3, 0.08, 48));
  const islandCapMesh = new THREE.Mesh(islandCapGeo, grassApronMat);
  islandCapMesh.position.y = 0.32;
  islandCapMesh.receiveShadow = true;
  group.add(islandCapMesh);

  // Concrete inner walkway ring between curb and steps
  const walkRingGeo = trackGeo(new THREE.RingGeometry(11.3, 12.95, 48));
  walkRingGeo.rotateX(-Math.PI / 2);
  const walkRingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x9b968e,
      roughness: 0.88,
      metalness: 0.02,
    }),
  );
  const walkRingMesh = new THREE.Mesh(walkRingGeo, walkRingMat);
  walkRingMesh.position.y = 0.37;
  walkRingMesh.receiveShadow = true;
  group.add(walkRingMesh);

  // 2. 7-Tier Circular Terracotta Brick Pedestal Steps
  const stepCount = 7;
  const baseRadius = 11.2;
  const topRadius = 5.1;
  const stepHeight = 0.25;
  const baseStartY = 0.36;

  for (let i = 0; i < stepCount; i++) {
    const t = i / (stepCount - 1);
    const r = THREE.MathUtils.lerp(baseRadius, topRadius, t);
    const y = baseStartY + i * stepHeight;

    const stepGeo = trackGeo(new THREE.CylinderGeometry(r, r + 0.08, stepHeight, 44));
    const stepMesh = new THREE.Mesh(stepGeo, [darkRiserMat, brickTopMat, darkRiserMat]);
    stepMesh.position.y = y + stepHeight * 0.5;
    stepMesh.castShadow = true;
    stepMesh.receiveShadow = true;
    group.add(stepMesh);
  }

  const summitY = baseStartY + stepCount * stepHeight; // ~2.11 m

  // 3. Sculpted Trimmed Green Hedges & Shrubs around the Stepped Terrace
  const hedgeClusters: Array<{
    angle: number;
    radius: number;
    y: number;
    sx: number;
    sy: number;
    sz: number;
    light?: boolean;
  }> = [
    // Flanking curved foreground hedges (like the photo)
    { angle: -0.78, radius: 9.6, y: 0.9, sx: 2.8, sy: 0.95, sz: 1.5, light: true },
    { angle: -0.52, radius: 7.4, y: 1.55, sx: 2.1, sy: 0.85, sz: 1.3 },
    { angle: 0.78, radius: 9.6, y: 0.9, sx: 2.8, sy: 0.95, sz: 1.5, light: true },
    { angle: 0.52, radius: 7.4, y: 1.55, sx: 2.1, sy: 0.85, sz: 1.3 },
    // Backside symmetric hedges
    { angle: Math.PI - 0.75, radius: 9.5, y: 0.9, sx: 2.8, sy: 0.95, sz: 1.5, light: true },
    { angle: Math.PI + 0.75, radius: 9.5, y: 0.9, sx: 2.8, sy: 0.95, sz: 1.5, light: true },
    // Upper accent bushes next to white pedestals
    { angle: -1.15, radius: 5.5, y: summitY + 0.15, sx: 1.35, sy: 0.8, sz: 1.15 },
    { angle: 1.15, radius: 5.5, y: summitY + 0.15, sx: 1.35, sy: 0.8, sz: 1.15 },
    { angle: Math.PI - 1.15, radius: 5.5, y: summitY + 0.15, sx: 1.35, sy: 0.8, sz: 1.15 },
    { angle: Math.PI + 1.15, radius: 5.5, y: summitY + 0.15, sx: 1.35, sy: 0.8, sz: 1.15 },
  ];

  const bushGeo = trackGeo(new THREE.SphereGeometry(1, 10, 7));
  for (const h of hedgeClusters) {
    const bush = new THREE.Mesh(bushGeo, h.light ? hedgeLightMat : hedgeDarkMat);
    bush.position.set(Math.sin(h.angle) * h.radius, h.y, Math.cos(h.angle) * h.radius);
    bush.rotation.y = h.angle;
    bush.scale.set(h.sx, h.sy, h.sz);
    bush.castShadow = true;
    bush.receiveShadow = true;
    group.add(bush);
  }

  // 4. Twin White Architectural Pedestal Pillars supporting the Scroll Banner
  const pillarBaseGeo = trackGeo(new THREE.BoxGeometry(1.75, 0.35, 1.55));
  const pillarShaftGeo = trackGeo(new THREE.BoxGeometry(1.32, 1.15, 1.15));
  const pillarCapGeo = trackGeo(new THREE.BoxGeometry(1.62, 0.22, 1.38));

  for (const xSign of [-1, 1]) {
    const px = xSign * 2.25;

    const base = new THREE.Mesh(pillarBaseGeo, whiteStoneMat);
    base.position.set(px, summitY + 0.17, 0);
    base.castShadow = true;
    base.receiveShadow = true;
    group.add(base);

    const shaft = new THREE.Mesh(pillarShaftGeo, whiteStoneMat);
    shaft.position.set(px, summitY + 0.88, 0);
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    group.add(shaft);

    const cap = new THREE.Mesh(pillarCapGeo, whiteStoneMat);
    cap.position.set(px, summitY + 1.52, 0);
    cap.castShadow = true;
    group.add(cap);
  }

  // Subtle warm architectural uplight accents tucked between pedestals
  const uplightGeo = trackGeo(new THREE.BoxGeometry(2.6, 0.12, 0.22));
  const uplightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffe4ad,
      emissive: 0xffcf7a,
      emissiveIntensity: 1.85,
      toneMapped: false,
    }),
  );
  for (const zSign of [-1, 1]) {
    const bar = new THREE.Mesh(uplightGeo, uplightMat);
    bar.position.set(0, summitY + 0.08, zSign * 1.1);
    group.add(bar);
  }

  // 5. Giant Sweeping Curved Thai Scroll Banner ("ป้ายม้วนคัมภีร์บางแสน")
  const scrollBaseY = summitY + 1.45; // ~3.56 m lowest center point
  const scrollSpanHalf = 6.2; // Total width ~12.4 m between scroll drums
  const scrollRise = 3.55; // Sweeps gracefully upward toward both tips (~7.1 m high!)
  const scrollHeight = 2.05; // Vertical band height of the black inscribed face
  const scrollThickness = 0.72;
  const scrollSamples = 32;

  // Parametric centerline curve y(u) for u in [-1, +1]
  const evalScrollY = (u: number): number => scrollBaseY + Math.pow(Math.abs(u), 1.88) * scrollRise;

  // 5a. Thick Cream-White Outer Structural Frame Body (curved solid extruded ribbon)
  const frameGeo = trackGeo(
    createCurvedScrollSolidGeometry(
      scrollSpanHalf,
      scrollHeight + 0.42,
      scrollThickness,
      scrollSamples,
      evalScrollY,
    ),
  );
  const frameMesh = new THREE.Mesh(frameGeo, whiteStoneMat);
  frameMesh.castShadow = true;
  frameMesh.receiveShadow = true;
  group.add(frameMesh);

  // 5b. Ornate Gold Molded Top & Bottom Border Rails along the U-curve
  for (const hOffset of [-(scrollHeight * 0.5 + 0.06), scrollHeight * 0.5 + 0.06]) {
    const railPoints: THREE.Vector3[] = [];
    for (let i = 0; i <= scrollSamples; i++) {
      const u = (i / scrollSamples) * 2 - 1;
      railPoints.push(new THREE.Vector3(u * scrollSpanHalf, evalScrollY(u) + hOffset, 0));
    }
    const railCurve = new THREE.CatmullRomCurve3(railPoints);
    const frontRailGeo = trackGeo(new THREE.TubeGeometry(railCurve, 36, 0.13, 8, false));
    frontRailGeo.translate(0, 0, scrollThickness * 0.46);
    const frontRail = new THREE.Mesh(frontRailGeo, goldTrimMat);
    frontRail.castShadow = true;
    group.add(frontRail);

    const backRailGeo = trackGeo(new THREE.TubeGeometry(railCurve, 36, 0.13, 8, false));
    backRailGeo.translate(0, 0, -scrollThickness * 0.46);
    const backRail = new THREE.Mesh(backRailGeo, goldTrimMat);
    group.add(backRail);
  }

  // 5c. Curved Inscribed Black-and-Gold Welcome Face (Front & Back!)
  const signTex = createBangsaenScrollSignTexture();
  textures.push(signTex);
  const signFaceMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: signTex,
      emissiveMap: signTex,
      emissive: 0xffd27a,
      emissiveIntensity: 0.42,
      roughness: 0.3,
      metalness: 0.25,
    }),
  );

  const frontFaceGeo = trackGeo(
    createCurvedScrollFaceGeometry(
      scrollSpanHalf - 0.1,
      scrollHeight - 0.06,
      scrollThickness * 0.5 + 0.03,
      scrollSamples,
      evalScrollY,
      false,
    ),
  );
  const frontFace = new THREE.Mesh(frontFaceGeo, signFaceMat);
  group.add(frontFace);

  const backFaceGeo = trackGeo(
    createCurvedScrollFaceGeometry(
      scrollSpanHalf - 0.1,
      scrollHeight - 0.06,
      -(scrollThickness * 0.5 + 0.03),
      scrollSamples,
      evalScrollY,
      true,
    ),
  );
  const backFace = new THREE.Mesh(backFaceGeo, signFaceMat);
  group.add(backFace);

  // 5d. Golden Decorative Thai Crest at the top-center of the scroll
  const crestGeo = trackGeo(new THREE.OctahedronGeometry(0.42, 0));
  const crestMesh = new THREE.Mesh(crestGeo, goldTrimMat);
  crestMesh.scale.set(1.5, 0.95, 0.65);
  crestMesh.position.set(0, scrollBaseY + scrollHeight * 0.5 + 0.42, 0);
  crestMesh.castShadow = true;
  group.add(crestMesh);

  // 5e. Rolled Scroll Drums & Golden Lotus Finial Tips at Both Upper Ends
  const drumRadius = 0.72;
  const drumLen = 2.45;
  const drumGeo = trackGeo(new THREE.CylinderGeometry(drumRadius, drumRadius, drumLen, 20));
  const goldBandGeo = trackGeo(new THREE.TorusGeometry(drumRadius + 0.03, 0.09, 10, 24));
  const capRingGeo = trackGeo(new THREE.CylinderGeometry(0.56, 0.74, 0.28, 16));
  const lotusKnobGeo = trackGeo(new THREE.ConeGeometry(0.42, 0.85, 14));

  for (const xSign of [-1, 1]) {
    const endGroup = new THREE.Group();
    const endX = xSign * (scrollSpanHalf + 0.25);
    const endY = evalScrollY(1.0) + 0.35;
    endGroup.position.set(endX, endY, 0);
    // Tilt the rolled scroll drum perpendicular to the rising scroll tip (top finial leans inward, bottom outward)
    endGroup.rotation.z = xSign * 0.72;

    // Rolled dark scroll cylinder aligned with Z (facing front-to-back? Wait: in the photo,
    // the scroll rolls run parallel to the banner height—i.e., tilted along the angled end edge!)
    const drum = new THREE.Mesh(drumGeo, blackGraniteMat);
    drum.castShadow = true;
    endGroup.add(drum);

    // Cream-white inner spiral flange rings
    for (const yOff of [-drumLen * 0.44, drumLen * 0.44]) {
      const band = new THREE.Mesh(goldBandGeo, goldTrimMat);
      band.rotation.x = Math.PI / 2;
      band.position.y = yOff;
      endGroup.add(band);
    }

    // Golden sculpted lotus finial tips protruding from top and bottom of each scroll drum
    for (const tipSign of [-1, 1]) {
      const capRing = new THREE.Mesh(capRingGeo, whiteStoneMat);
      capRing.position.y = tipSign * (drumLen * 0.5 + 0.12);
      if (tipSign < 0) capRing.rotation.x = Math.PI;
      endGroup.add(capRing);

      const lotus = new THREE.Mesh(lotusKnobGeo, goldTrimMat);
      lotus.position.y = tipSign * (drumLen * 0.5 + 0.62);
      if (tipSign < 0) lotus.rotation.x = Math.PI;
      lotus.castShadow = true;
      endGroup.add(lotus);
    }

    group.add(endGroup);
  }

  const dispose = (): void => {
    for (const t of textures) t.dispose();
    for (const m of materials) m.dispose();
    for (const g of geometries) g.dispose();
    group.clear();
  };

  return { group, dispose };
}

/**
 * Generates a curved solid 3D slab following the parametric U-arc `evalY(u)`.
 */
function createCurvedScrollSolidGeometry(
  halfSpan: number,
  bandHeight: number,
  thickness: number,
  segments: number,
  evalY: (u: number) => number,
): THREE.BufferGeometry {
  const halfH = bandHeight * 0.5;
  const halfT = thickness * 0.5;
  const positions: number[] = [];
  const indices: number[] = [];

  // 4 cross-section corners per slice: 0=topFront, 1=botFront, 2=botBack, 3=topBack
  for (let i = 0; i <= segments; i++) {
    const u = (i / segments) * 2 - 1;
    const x = u * halfSpan;
    const cy = evalY(u);

    positions.push(
      x, cy + halfH, halfT,
      x, cy - halfH, halfT,
      x, cy - halfH, -halfT,
      x, cy + halfH, -halfT,
    );

    if (i > 0) {
      const a = (i - 1) * 4;
      const b = i * 4;
      // Front face (0-1)
      indices.push(a + 0, a + 1, b + 0, a + 1, b + 1, b + 0);
      // Bottom face (1-2)
      indices.push(a + 1, a + 2, b + 1, a + 2, b + 2, b + 1);
      // Back face (2-3)
      indices.push(a + 2, a + 3, b + 2, a + 3, b + 3, b + 2);
      // Top face (3-0)
      indices.push(a + 3, a + 0, b + 3, a + 0, b + 0, b + 3);
    }
  }

  // Left & right end caps
  const last = segments * 4;
  indices.push(0, 3, 1, 1, 3, 2);
  indices.push(last + 0, last + 1, last + 3, last + 1, last + 2, last + 3);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a single curved UV-mapped banner face matching the scroll arc so Thai/English
 * welcome typography wraps smoothly along the curve.
 */
function createCurvedScrollFaceGeometry(
  halfSpan: number,
  bandHeight: number,
  zOffset: number,
  segments: number,
  evalY: (u: number) => number,
  flipFacing: boolean,
): THREE.BufferGeometry {
  const halfH = bandHeight * 0.5;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const u = t * 2 - 1;
    const x = u * halfSpan;
    const cy = evalY(u);
    const uvX = flipFacing ? 1 - t : t;

    positions.push(x, cy + halfH, zOffset);
    uvs.push(uvX, 1);

    positions.push(x, cy - halfH, zOffset);
    uvs.push(uvX, 0);

    if (i > 0) {
      const a = (i - 1) * 2;
      const b = i * 2;
      if (flipFacing) {
        indices.push(a + 0, b + 0, a + 1, a + 1, b + 0, b + 1);
      } else {
        indices.push(a + 0, a + 1, b + 0, a + 1, b + 1, b + 0);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Creates alternating black & white roundabout curb paint texture. */
function createCurbStripeTexture(): THREE.CanvasTexture {
  const width = 512;
  const height = 64;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const stripeCount = 32;
    const stripeW = width / stripeCount;
    for (let i = 0; i < stripeCount; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#f0f1f3' : '#1b1d22';
      ctx.fillRect(i * stripeW, 0, stripeW + 1, height);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(2, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Renders the iconic Bangsaen Welcome Scroll typography onto a crisp 1024x256 canvas:
 *   เทศบาลเมืองแสนสุข
 *   ขอต้อนรับสู่หาดบางแสน
 *   ด้วยความยินดียิ่ง
 *   WELCOME TO BANGSAEN BEACH
 */
function createBangsaenScrollSignTexture(): THREE.CanvasTexture {
  const width = 1024;
  const height = 256;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    // Glossy dark granite scroll backdrop
    const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
    bgGrad.addColorStop(0, '#1a1e24');
    bgGrad.addColorStop(0.5, '#111418');
    bgGrad.addColorStop(1, '#1a1e24');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    // Subtle inner golden hairline borders
    ctx.strokeStyle = '#d8a93c';
    ctx.lineWidth = 6;
    ctx.strokeRect(10, 12, width - 20, height - 24);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Gold emblem star/crest at top center
    ctx.fillStyle = '#f2c963';
    ctx.beginPath();
    ctx.arc(width * 0.5, 38, 12, 0, Math.PI * 2);
    ctx.fill();

    // Metallic gold text gradient
    const goldGrad = ctx.createLinearGradient(0, 45, 0, 225);
    goldGrad.addColorStop(0, '#ffe399');
    goldGrad.addColorStop(0.5, '#e2b144');
    goldGrad.addColorStop(1, '#f7d882');
    ctx.fillStyle = goldGrad;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 2;

    ctx.font = '600 26px "Sarabun", "Tahoma", "Segoe UI", sans-serif';
    ctx.fillText('เทศบาลเมืองแสนสุข', width * 0.5, 76);

    ctx.font = '700 44px "Sarabun", "Tahoma", "Segoe UI", sans-serif';
    ctx.fillText('ขอต้อนรับสู่หาดบางแสน', width * 0.5, 126);

    ctx.font = '600 28px "Sarabun", "Tahoma", "Segoe UI", sans-serif';
    ctx.fillText('ด้วยความยินดียิ่ง', width * 0.5, 170);

    ctx.font = '700 25px "Segoe UI", "Helvetica Neue", Arial, sans-serif';
    ctx.fillText('WELCOME TO BANGSAEN BEACH', width * 0.5, 212);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}
