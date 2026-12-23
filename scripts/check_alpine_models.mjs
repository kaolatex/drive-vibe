/**
 * Zero-browser Node.js validator for Drive Vibe v0.2.1 Alpine Pass `.glb` / `.gltf` assets.
 *
 * Inspects:
 * - File size (MB) against per-asset budget, 15 MB project rule, and 25 MiB Cloudflare limit
 * - Draco compression status (`KHR_draco_mesh_compression`)
 * - Mesh, primitive, material, and texture counts
 * - Embedded PNG / JPEG / WebP texture pixel dimensions (`<= 1024-2048px`)
 * - Triangle count (via indices/POSITION accessors or Draco extension metadata)
 * - World/root AABB bounding box (`size X/Y/Z` and `min.y` pivot check, including Chalet plinth < 0)
 *
 * Usage:
 *   node scripts/check_alpine_models.mjs
 *   node scripts/check_alpine_models.mjs public/assets/models/alpine raw_assets/alpine
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const TARGET_SPECS = {
  'spruce_hero.glb': { maxMb: 4.0, maxTris: 8500, maxMats: 4, expectDraco: true, note: 'Realistic PBR nearRoad spruce (~12.2m, bark + layered alpha branch cards, 1K-2K)' },
  'spruce_far.glb': { maxMb: 1.0, maxTris: 900, maxMats: 3, expectDraco: true, note: 'Realistic LOD far background spruce (~12.2m, matched silhouette & alpha cards)' },
  'chalet_a.glb': { maxMb: 6.0, maxTris: 22000, maxMats: 6, expectDraco: true, expectPlinth: true, note: 'Realistic Swiss Chalet A (~8.6x7.5x10.8m + stone plinth y <= -2.8m, 1K-2K PBR)' },
  'chalet_b.glb': { maxMb: 6.0, maxTris: 22000, maxMats: 6, expectDraco: true, expectPlinth: true, note: 'Realistic Swiss Chalet B (~8.6x7.5x10.8m + stone plinth y <= -2.8m, 1K-2K PBR)' },
  'boulder_a.glb': { maxMb: 2.0, maxTris: 5000, maxMats: 2, expectDraco: true, note: 'Photogrammetry granite boulder A (~1m radius, 1K-2K PBR, layer 1)' },
  'boulder_b.glb': { maxMb: 2.0, maxTris: 5000, maxMats: 2, expectDraco: true, note: 'Photogrammetry granite boulder B (~1m radius, 1K-2K PBR, layer 1)' },
  'fence_segment.glb': { maxMb: 1.0, maxTris: 2000, maxMats: 2, expectDraco: true, note: 'Realistic weathered alpine wooden fence (~3.55m L x 1.25m H, 1K PBR)' },
};

function parseImageDimensions(buf) {
  if (!buf || buf.length < 30) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), fmt: 'PNG' };
  }
  // WebP: RIFF....WEBP
  if (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8 ' && buf.length >= 30) {
      return {
        width: buf.readUInt16LE(26) & 0x3fff,
        height: buf.readUInt16LE(28) & 0x3fff,
        fmt: 'WEBP',
      };
    }
    if (chunk === 'VP8L' && buf.length >= 25) {
      const b0 = buf[21];
      const b1 = buf[22];
      const b2 = buf[23];
      const b3 = buf[24];
      const width = 1 + (((b1 & 0x3f) << 8) | b0);
      const height = 1 + (((b3 & 0xf) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
      return { width, height, fmt: 'WEBP' };
    }
    if (chunk === 'VP8X' && buf.length >= 30) {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return { width, height, fmt: 'WEBP' };
    }
  }
  // JPEG: FF D8 ... SOF0/SOF2
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = buf[offset + 1];
      if (marker === 0xff) {
        offset++;
        continue;
      }
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        return {
          height: buf.readUInt16BE(offset + 5),
          width: buf.readUInt16BE(offset + 7),
          fmt: 'JPG',
        };
      }
      if (marker === 0xd9 || marker === 0xda) break;
      const segLen = buf.readUInt16BE(offset + 2);
      if (segLen < 2) break;
      offset += 2 + segLen;
    }
  }
  return null;
}

function mulMat4(a, b) {
  const out = new Float64Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        a[0 * 4 + row] * b[col * 4 + 0] +
        a[1 * 4 + row] * b[col * 4 + 1] +
        a[2 * 4 + row] * b[col * 4 + 2] +
        a[3 * 4 + row] * b[col * 4 + 3];
    }
  }
  return out;
}

function nodeLocalMatrix(node) {
  if (Array.isArray(node.matrix) && node.matrix.length === 16) {
    return Float64Array.from(node.matrix);
  }
  const t = node.translation ?? [0, 0, 0];
  const q = node.rotation ?? [0, 0, 0, 1];
  const s = node.scale ?? [1, 1, 1];
  const [x, y, z, w] = q;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  const sx = s[0], sy = s[1], sz = s[2];
  return Float64Array.from([
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    t[0], t[1], t[2], 1,
  ]);
}

function parseGltfOrGlb(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const stat = fs.statSync(filePath);
  const raw = fs.readFileSync(filePath);
  let json;
  let binChunk = null;

  if (ext === '.glb') {
    if (raw.length < 20 || raw.toString('ascii', 0, 4) !== 'glTF') {
      throw new Error('Invalid GLB header magic');
    }
    const version = raw.readUInt32LE(4);
    if (version !== 2) throw new Error(`Unsupported GLB version ${version}`);

    let offset = 12;
    while (offset + 8 <= raw.length) {
      const chunkLen = raw.readUInt32LE(offset);
      const chunkType = raw.readUInt32LE(offset + 4);
      const chunkData = raw.subarray(offset + 8, offset + 8 + chunkLen);
      if (chunkType === 0x4e4f534a) {
        json = JSON.parse(chunkData.toString('utf8'));
      } else if (chunkType === 0x004e4942 && !binChunk) {
        binChunk = chunkData;
      }
      offset += 8 + chunkLen;
    }
  } else {
    json = JSON.parse(raw.toString('utf8'));
  }

  if (!json) throw new Error('Missing glTF JSON chunk');

  const accessors = json.accessors ?? [];
  const meshes = json.meshes ?? [];
  const materials = json.materials ?? [];
  const textures = json.textures ?? [];
  const images = json.images ?? [];
  const bufferViews = json.bufferViews ?? [];
  const nodes = json.nodes ?? [];
  const extUsed = new Set(json.extensionsUsed ?? []);
  const usesDraco = extUsed.has('KHR_draco_mesh_compression');

  let totalTriangles = 0;
  let totalPrimitives = 0;
  const meshNames = [];

  for (const mesh of meshes) {
    meshNames.push(mesh.name || '(unnamed)');
    for (const prim of mesh.primitives ?? []) {
      totalPrimitives++;
      const mode = prim.mode ?? 4;
      if (mode !== 4) continue;
      if (prim.indices !== undefined && accessors[prim.indices]) {
        totalTriangles += Math.floor(accessors[prim.indices].count / 3);
      } else if (prim.attributes?.POSITION !== undefined && accessors[prim.attributes.POSITION]) {
        totalTriangles += Math.floor(accessors[prim.attributes.POSITION].count / 3);
      }
    }
  }

  // Compute approximate world AABB from accessor min/max transformed by scene node hierarchy
  const minB = [Infinity, Infinity, Infinity];
  const maxB = [-Infinity, -Infinity, -Infinity];
  const expandMeshBounds = (meshIdx, worldMat) => {
    const mesh = meshes[meshIdx];
    if (!mesh) return;
    for (const prim of mesh.primitives ?? []) {
      const posAcc = accessors[prim.attributes?.POSITION];
      if (!posAcc || !Array.isArray(posAcc.min) || !Array.isArray(posAcc.max)) continue;
      const xs = [posAcc.min[0], posAcc.max[0]];
      const ys = [posAcc.min[1], posAcc.max[1]];
      const zs = [posAcc.min[2], posAcc.max[2]];
      for (const cx of xs) {
        for (const cy of ys) {
          for (const cz of zs) {
            const wx = worldMat[0] * cx + worldMat[4] * cy + worldMat[8] * cz + worldMat[12];
            const wy = worldMat[1] * cx + worldMat[5] * cy + worldMat[9] * cz + worldMat[13];
            const wz = worldMat[2] * cx + worldMat[6] * cy + worldMat[10] * cz + worldMat[14];
            if (wx < minB[0]) minB[0] = wx;
            if (wy < minB[1]) minB[1] = wy;
            if (wz < minB[2]) minB[2] = wz;
            if (wx > maxB[0]) maxB[0] = wx;
            if (wy > maxB[1]) maxB[1] = wy;
            if (wz > maxB[2]) maxB[2] = wz;
          }
        }
      }
    }
  };

  const visitNode = (nodeIdx, parentMat) => {
    const node = nodes[nodeIdx];
    if (!node) return;
    const worldMat = mulMat4(parentMat, nodeLocalMatrix(node));
    if (node.mesh !== undefined) expandMeshBounds(node.mesh, worldMat);
    for (const childIdx of node.children ?? []) {
      visitNode(childIdx, worldMat);
    }
  };

  const identity = Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const sceneIdx = json.scene ?? 0;
  const rootNodes = json.scenes?.[sceneIdx]?.nodes ?? nodes.map((_, i) => i);
  if (nodes.length > 0) {
    for (const ni of rootNodes) visitNode(ni, identity);
  } else {
    for (let mi = 0; mi < meshes.length; mi++) expandMeshBounds(mi, identity);
  }

  // Sum external .bin buffers + external image files for multi-file .gltf packages
  let totalBytes = stat.size;
  const baseDir = path.dirname(filePath);
  for (const bufDef of json.buffers ?? []) {
    if (bufDef.uri && !bufDef.uri.startsWith('data:')) {
      const bp = path.join(baseDir, decodeURIComponent(bufDef.uri));
      if (fs.existsSync(bp)) totalBytes += fs.statSync(bp).size;
    }
  }

  // Inspect texture resolutions (embedded bufferView or external relative URI)
  let maxTexDim = 0;
  const texInfos = [];
  const countedExtFiles = new Set();
  for (const img of images) {
    let imgBuf = null;
    if (img.bufferView !== undefined && binChunk && bufferViews[img.bufferView]) {
      const bv = bufferViews[img.bufferView];
      const off = bv.byteOffset ?? 0;
      imgBuf = binChunk.subarray(off, off + bv.byteLength);
    } else if (img.uri && !img.uri.startsWith('data:')) {
      const extPath = path.join(baseDir, decodeURIComponent(img.uri));
      if (fs.existsSync(extPath)) {
        imgBuf = fs.readFileSync(extPath);
        if (!countedExtFiles.has(extPath)) {
          countedExtFiles.add(extPath);
          totalBytes += imgBuf.length;
        }
      }
    }
    const dim = parseImageDimensions(imgBuf);
    if (dim) {
      maxTexDim = Math.max(maxTexDim, dim.width, dim.height);
      texInfos.push(`${dim.width}x${dim.height} ${dim.fmt}`);
    }
  }

  return {
    sizeMb: totalBytes / (1024 * 1024),
    usesDraco,
    meshes: meshes.length,
    meshNames,
    primitives: totalPrimitives,
    materials: materials.length,
    materialNames: materials.map((m) => m.name || '(unnamed)'),
    textures: textures.length,
    maxTexDim,
    texInfos,
    triangles: totalTriangles,
    bounds:
      minB[0] < Infinity
        ? {
            min: minB,
            max: maxB,
            size: [maxB[0] - minB[0], maxB[1] - minB[1], maxB[2] - minB[2]],
          }
        : null,
  };
}

function collectModelFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectModelFiles(full));
    } else if (/\.(glb|gltf)$/i.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const args = process.argv.slice(2);
const scanDirs =
  args.length > 0
    ? args.map((p) => path.resolve(ROOT, p))
    : [
        path.join(ROOT, 'public', 'assets', 'models', 'alpine'),
        path.join(ROOT, 'raw_assets', 'alpine'),
      ];

console.log('=== Drive Vibe v0.2.1 — Alpine 3D Model Audit ===');

for (const dir of scanDirs) {
  const relDir = path.relative(ROOT, dir);
  const files = collectModelFiles(dir);
  console.log(`\n[${relDir}] (${files.length} model file(s))`);

  for (const file of files) {
    const rel = path.relative(ROOT, file);
    const base = path.basename(file);
    const spec = TARGET_SPECS[base];
    try {
      const info = parseGltfOrGlb(file);
      const warnings = [];
      if (info.sizeMb > 25) warnings.push('EXCEEDS 25 MiB CLOUDFLARE LIMIT');
      else if (info.sizeMb > 15) warnings.push('EXCEEDS 15 MB PROJECT RULE');
      if (spec) {
        if (info.sizeMb > spec.maxMb) warnings.push(`size ${info.sizeMb.toFixed(2)}MB > target ${spec.maxMb}MB`);
        if (info.triangles > spec.maxTris) warnings.push(`tris ${info.triangles} > target ${spec.maxTris}`);
        if (info.materials > spec.maxMats) warnings.push(`mats ${info.materials} > target ${spec.maxMats}`);
        if (spec.expectDraco && !info.usesDraco) warnings.push('Draco compression NOT detected');
        if (spec.expectPlinth && info.bounds && info.bounds.min[1] > -2.5) {
          warnings.push(`Chalet plinth min.y=${info.bounds.min[1].toFixed(2)}m (expected <= -2.8m)`);
        }
      }
      if (info.maxTexDim > 2048) warnings.push(`texture ${info.maxTexDim}px > 2048px mobile cap`);

      const bStr = info.bounds
        ? `size=(${info.bounds.size.map((v) => v.toFixed(2)).join(' x ')})m, minY=${info.bounds.min[1].toFixed(2)}m`
        : 'bounds=n/a';
      const status = warnings.length === 0 ? 'OK' : `WARN: ${warnings.join('; ')}`;
      console.log(
        `  • ${rel}\n` +
          `    ${info.sizeMb.toFixed(2)} MB | tris=${info.triangles} | meshes=${info.meshes} (${info.meshNames.join(', ')}) | mats=${info.materials} (${info.materialNames.join(', ')}) | draco=${info.usesDraco} | maxTex=${info.maxTexDim || 'ext'}px | ${bStr}\n` +
          `    -> ${status}`,
      );
    } catch (err) {
      console.log(`  ✗ ${rel}: ${err.message}`);
    }
  }
}

const prodDir = path.join(ROOT, 'public', 'assets', 'models', 'alpine');
console.log('\n=== Target Readiness Checklist (public/assets/models/alpine/) ===');
for (const [fileName, spec] of Object.entries(TARGET_SPECS)) {
  const exists = fs.existsSync(path.join(prodDir, fileName));
  console.log(`  [${exists ? 'READY' : 'MISSING'}] ${fileName.padEnd(20)} — ${spec.note}`);
}
