/**
 * Downloads real CC0 PBR textures, 2K mountain HDRI, and nature rock GLB
 * from the Poly Haven REST API into `public/textures/alpine/`, `public/hdri/`,
 * and `public/models/alpine/`.
 *
 * Run: `node scripts/fetch_alpine_assets.mjs`
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const TEX_DIR = path.join(ROOT, 'public', 'textures', 'alpine');
const HDRI_DIR = path.join(ROOT, 'public', 'hdri');
const MODEL_DIR = path.join(ROOT, 'public', 'models', 'alpine');

fs.mkdirSync(TEX_DIR, { recursive: true });
fs.mkdirSync(HDRI_DIR, { recursive: true });
fs.mkdirSync(MODEL_DIR, { recursive: true });

const HEADERS = { 'User-Agent': 'DriveVibe-AssetFetcher/1.0' };

async function fetchJson(url) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function downloadFile(url, destPath) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status} downloading ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(destPath, buf);
  const mb = (buf.length / (1024 * 1024)).toFixed(2);
  console.log(`  ✓ ${path.relative(ROOT, destPath)} (${mb} MB)`);
  return buf.length;
}

function pickTextureUrl(filesJson, mapCandidates, resCandidates = ['1k', '2k']) {
  for (const mapKey of mapCandidates) {
    const mapObj = filesJson[mapKey];
    if (!mapObj) continue;
    for (const res of resCandidates) {
      const resObj = mapObj[res];
      if (!resObj) continue;
      if (resObj.jpg?.url) return { url: resObj.jpg.url, ext: 'jpg' };
      if (resObj.png?.url) return { url: resObj.png.url, ext: 'png' };
    }
  }
  return null;
}

async function downloadTextureSet(slotName, candidateIds, preferRes = ['1k', '2k']) {
  let chosenId = null;
  let filesJson = null;
  for (const id of candidateIds) {
    try {
      const data = await fetchJson(`https://api.polyhaven.com/files/${id}`);
      if (data && (data.Diffuse || data.diff || data.albedo)) {
        chosenId = id;
        filesJson = data;
        break;
      }
    } catch {
      // Try next candidate
    }
  }
  if (!chosenId || !filesJson) {
    throw new Error(`Could not find valid Poly Haven texture for slot "${slotName}"`);
  }

  console.log(`\n[Texture] ${slotName} ← Poly Haven "${chosenId}"`);
  const diff = pickTextureUrl(filesJson, ['Diffuse', 'diff', 'col', 'albedo'], preferRes);
  const nor = pickTextureUrl(filesJson, ['nor_gl', 'Normal', 'nor_dx'], preferRes);
  const rough = pickTextureUrl(filesJson, ['Rough', 'rough', 'roughness'], preferRes);

  if (!diff) throw new Error(`Missing Diffuse map for ${chosenId}`);
  await downloadFile(diff.url, path.join(TEX_DIR, `${slotName}_diff.${diff.ext}`));
  if (nor) await downloadFile(nor.url, path.join(TEX_DIR, `${slotName}_nor.${nor.ext}`));
  if (rough) await downloadFile(rough.url, path.join(TEX_DIR, `${slotName}_rough.${rough.ext}`));
  return chosenId;
}

async function downloadMountainHdri() {
  console.log('\n[HDRI] Searching Poly Haven Alpine/mountain HDRIs...');
  const candidates = [
    'alps_field',
    'rocky_ridge',
    'horn-koppe_snow',
    'rosendal_mountain_midmorning',
    'fouriesburg_mountain_midday',
    'winter_sky',
    'kloofendal_48d_partly_cloudy_puresky',
  ];

  // Query live nature HDRIs on Poly Haven and promote alpine/mountain panoramas
  try {
    const assets = await fetchJson('https://api.polyhaven.com/assets?t=hdris&c=nature');
    const keys = Object.keys(assets);
    const ranked = keys.filter((k) => /alp|snow|mount|ridge|winter|valley/i.test(k));
    console.log(`  Found ${ranked.length} alpine/mountain HDRIs (sample: ${ranked.slice(0, 8).join(', ')})`);
  } catch (e) {
    console.warn('  Warning: category query failed, falling back to preset HDRI list:', e.message);
  }

  for (const id of candidates) {
    try {
      const files = await fetchJson(`https://api.polyhaven.com/files/${id}`);
      const hdr2k = files?.hdri?.['2k']?.hdr?.url;
      const hdr1k = files?.hdri?.['1k']?.hdr?.url;
      const chosen = hdr2k ?? hdr1k;
      if (!chosen) continue;
      // Check file size via HEAD if available (keep <= 12 MB for snappy web loads)
      const head = await fetch(chosen, { method: 'HEAD', headers: HEADERS });
      const sizeBytes = Number(head.headers.get('content-length') || 0);
      const sizeMb = sizeBytes / (1024 * 1024);
      const urlToDownload = sizeBytes > 14 * 1024 * 1024 && hdr1k ? hdr1k : chosen;
      console.log(`  Selected HDRI "${id}" (${sizeMb ? sizeMb.toFixed(1) + ' MB' : 'unknown size'})`);
      await downloadFile(urlToDownload, path.join(HDRI_DIR, 'alpine_day.hdr'));
      return id;
    } catch {
      // Try next candidate
    }
  }
  throw new Error('Failed to download any mountain HDRI from Poly Haven.');
}

async function downloadRockModel() {
  console.log('\n[Model] Searching Poly Haven rock GLB...');
  const candidates = ['rock_07', 'rock_moss_set_01', 'boulder_01', 'rock_face_03', 'namaqualand_boulder_02'];
  try {
    const assets = await fetchJson('https://api.polyhaven.com/assets?t=models&c=nature');
    const rockKeys = Object.keys(assets).filter((k) => /rock|boulder|stone/i.test(k));
    console.log(`  Found ${rockKeys.length} nature rock models (sample: ${rockKeys.slice(0, 6).join(', ')})`);
    for (const k of rockKeys.slice(0, 8)) {
      if (!candidates.includes(k)) candidates.push(k);
    }
  } catch (e) {
    console.warn('  Warning: model query failed:', e.message);
  }

  for (const id of candidates) {
    try {
      const files = await fetchJson(`https://api.polyhaven.com/files/${id}`);
      const gltfObj = files?.gltf?.['1k']?.gltf || files?.gltf?.['2k']?.gltf;
      const glbUrl = gltfObj?.url;
      if (!glbUrl) continue;
      // Poly Haven gltf bundles often reference external `.bin`/textures; prefer standalone `.glb` if listed!
      if (files?.gltf?.['1k']?.glb?.url) {
        const bytes = await downloadFile(files.gltf['1k'].glb.url, path.join(MODEL_DIR, 'alpine_rock.glb'));
        if (bytes > 2000) return id;
      }
      // Check if gltf has embedded include map — if not, download & report
      if (gltfObj.url.endsWith('.glb')) {
        await downloadFile(glbUrl, path.join(MODEL_DIR, 'alpine_rock.glb'));
        return id;
      }
    } catch {
      // Try next candidate
    }
  }
  console.log('  Note: No standalone single-file `.glb` rock found on Poly Haven (their models use multi-file `.gltf`). Procedural displaced rock mesh will use our real `cliff_side` PBR texture!');
  return null;
}

async function main() {
  console.log('=== Fetching Swiss Alpine Pass Assets from Poly Haven API ===');
  const grass = await downloadTextureSet('grass', ['grass_ground', 'aerial_grass_rock', 'forrest_ground_01', 'grass_path_2'], ['1k']);
  const cliff = await downloadTextureSet('cliff', ['cliff_side', 'rock_face', 'granite_tile'], ['1k']);
  const snow = await downloadTextureSet('snow', ['snow_04', 'snow_02', 'snow_01'], ['1k']);
  const asphalt = await downloadTextureSet('asphalt', ['asphalt_02', 'asphalt_04', 'road_asphalt'], ['1k']);
  const hdri = await downloadMountainHdri();
  const rock = await downloadRockModel();

  const manifest = {
    fetchedAt: new Date().toISOString(),
    source: 'Poly Haven (CC0)',
    textures: { grass, cliff, snow, asphalt },
    hdri,
    rockModel: rock,
  };
  fs.writeFileSync(path.join(TEX_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log('\n=== DONE! Manifest saved to public/textures/alpine/manifest.json ===');
  console.log(JSON.stringify(manifest, null, 2));
}

main().catch((err) => {
  console.error('FETCH FAILED:', err);
  process.exit(1);
});
