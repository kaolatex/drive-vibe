/**
 * Downloads 2K CC0 PBR textures (Diffuse, nor_gl, Rough) and a Pure-Sky 2K HDRI
 * (used strictly for `scene.environment` car reflections, never `scene.background`)
 * from the Poly Haven REST API into `public/textures/alpine/` and `public/hdri/`.
 *
 * Verifies every downloaded file exists and is > 50 KB.
 * Run: `node scripts/fetch_alpine_assets.mjs`
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const TEX_DIR = path.join(ROOT, 'public', 'textures', 'alpine');
const HDRI_DIR = path.join(ROOT, 'public', 'hdri');

fs.mkdirSync(TEX_DIR, { recursive: true });
fs.mkdirSync(HDRI_DIR, { recursive: true });

const HEADERS = { 'User-Agent': 'DriveVibe-AssetFetcher/2.0' };
const MIN_VALID_BYTES = 50 * 1024; // > 50 KB strict validation

async function fetchJson(url) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function downloadFile(url, destPath) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status} downloading ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < MIN_VALID_BYTES) {
    throw new Error(
      `Downloaded file too small (${buf.length} bytes < 50 KB): ${destPath}`,
    );
  }
  fs.writeFileSync(destPath, buf);
  const mb = (buf.length / (1024 * 1024)).toFixed(2);
  console.log(`  ✓ ${path.relative(ROOT, destPath)} (${mb} MB)`);
  return buf.length;
}

function pickTextureUrl(filesJson, mapCandidates, resCandidates = ['2k', '1k']) {
  for (const mapKey of mapCandidates) {
    const mapObj = filesJson[mapKey];
    if (!mapObj) continue;
    for (const res of resCandidates) {
      const resObj = mapObj[res];
      if (!resObj) continue;
      if (resObj.jpg?.url) return { url: resObj.jpg.url, ext: 'jpg', res };
      if (resObj.png?.url) return { url: resObj.png.url, ext: 'png', res };
    }
  }
  return null;
}

async function downloadTextureSet(slotName, candidateIds, preferRes = ['2k', '1k']) {
  let chosenId = null;
  let filesJson = null;
  for (const id of candidateIds) {
    try {
      const data = await fetchJson(`https://api.polyhaven.com/files/${id}`);
      if (data && (data.Diffuse || data.diff || data.col || data.albedo)) {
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

  const diff = pickTextureUrl(filesJson, ['Diffuse', 'diff', 'col', 'albedo'], preferRes);
  const nor = pickTextureUrl(filesJson, ['nor_gl', 'Normal', 'nor_dx'], preferRes);
  const rough = pickTextureUrl(filesJson, ['Rough', 'rough', 'roughness'], preferRes);

  if (!diff || !nor || !rough) {
    throw new Error(`Incomplete PBR maps (Diffuse/nor_gl/Rough) for ${chosenId}`);
  }

  console.log(`\n[2K PBR] ${slotName} ← Poly Haven "${chosenId}" (${diff.res.toUpperCase()})`);
  await downloadFile(diff.url, path.join(TEX_DIR, `${slotName}_diff.jpg`));
  await downloadFile(nor.url, path.join(TEX_DIR, `${slotName}_nor.jpg`));
  await downloadFile(rough.url, path.join(TEX_DIR, `${slotName}_rough.jpg`));
  return { id: chosenId, resolution: diff.res };
}

async function downloadPureSkyEnvironmentHdri() {
  console.log('\n[Environment HDRI] Downloading 2K Pure-Sky HDRI (for vehicle reflections ONLY)...');
  const candidates = [
    'kloofendal_48d_partly_cloudy_puresky',
    'kloppenheim_06_puresky',
    'drakensberg_solitary_mountain_puresky',
    'rocky_ridge_puresky',
  ];

  for (const id of candidates) {
    try {
      const files = await fetchJson(`https://api.polyhaven.com/files/${id}`);
      const url = files?.hdri?.['2k']?.hdr?.url ?? files?.hdri?.['1k']?.hdr?.url;
      if (!url) continue;
      console.log(`  Selected Pure-Sky HDRI "${id}"`);
      await downloadFile(url, path.join(HDRI_DIR, 'alpine_day.hdr'));
      return id;
    } catch {
      // Try next candidate
    }
  }
  throw new Error('Failed to download Pure-Sky environment HDRI.');
}

async function main() {
  console.log('=== Fetching 2K Swiss Alpine Pass PBR Assets from Poly Haven API ===');
  const grass = await downloadTextureSet(
    'grass',
    ['leafy_grass', 'grass_path_2', 'grass_ground'],
    ['2k', '1k'],
  );
  const cliff = await downloadTextureSet(
    'cliff',
    ['marble_cliff_02', 'marble_cliff_01', 'gray_rocks', 'rock_face'],
    ['2k', '1k'],
  );
  // Avoid snow_04 (muddy tire ruts); prefer clean powdery snow_02 / snow_03
  const snow = await downloadTextureSet(
    'snow',
    ['snow_02', 'snow_03'],
    ['2k', '1k'],
  );
  const asphalt = await downloadTextureSet(
    'asphalt',
    ['asphalt_02', 'asphalt_04'],
    ['2k', '1k'],
  );
  const pebble = await downloadTextureSet(
    'pebble',
    ['dry_river_pebbles', 'clean_pebbles', 'dry_riverbed_rock'],
    ['2k', '1k'],
  );
  const hdri = await downloadPureSkyEnvironmentHdri();

  // Final verification pass: ensure every required file exists on disk and exceeds 50 KB
  const requiredFiles = [
    ...['grass', 'cliff', 'snow', 'asphalt', 'pebble'].flatMap((s) => [
      path.join(TEX_DIR, `${s}_diff.jpg`),
      path.join(TEX_DIR, `${s}_nor.jpg`),
      path.join(TEX_DIR, `${s}_rough.jpg`),
    ]),
    path.join(HDRI_DIR, 'alpine_day.hdr'),
  ];

  for (const file of requiredFiles) {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size < MIN_VALID_BYTES) {
      throw new Error(`Verification failed for ${file} (${stat.size} bytes)`);
    }
  }

  const manifest = {
    fetchedAt: new Date().toISOString(),
    source: 'Poly Haven (CC0 2K PBR)',
    textures: { grass, cliff, snow, asphalt, pebble },
    environmentHdriOnly: hdri,
  };
  fs.writeFileSync(path.join(TEX_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`\n=== VERIFIED ${requiredFiles.length} FILES (>50KB each)! ===`);
  console.log(JSON.stringify(manifest, null, 2));
}

main().catch((err) => {
  console.error('FETCH FAILED:', err);
  process.exit(1);
});
