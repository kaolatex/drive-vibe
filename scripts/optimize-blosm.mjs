/**
 * Optimizes Blender (Blosm) `.glb` map exports placed in `public/models/blosm/`
 * using `@gltf-transform/cli`:
 *   - Resizes embedded textures to max 1024px (or pass `--size 2048`)
 *   - Compresses textures to WebP
 *   - Applies Draco geometry compression
 *
 * Usage:
 *   npm run optimize:blosm
 *   npm run optimize:blosm -- --size 2048
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const BLOSM_DIR = path.join(PROJECT_ROOT, 'public', 'models', 'blosm');

function parseTextureSize(argv) {
  const idx = argv.indexOf('--size');
  if (idx !== -1 && argv[idx + 1]) {
    const parsed = Number.parseInt(argv[idx + 1], 10);
    if (Number.isFinite(parsed) && parsed >= 256 && parsed <= 4096) {
      return parsed;
    }
  }
  return 1024;
}

function formatMB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function main() {
  const textureSize = parseTextureSize(process.argv.slice(2));
  fs.mkdirSync(BLOSM_DIR, { recursive: true });

  const glbFiles = fs
    .readdirSync(BLOSM_DIR)
    .filter((f) => f.toLowerCase().endsWith('.glb') && !f.toLowerCase().endsWith('.tmp.glb'));

  if (glbFiles.length === 0) {
    console.log(
      `[optimize:blosm] No .glb files found in ${path.relative(PROJECT_ROOT, BLOSM_DIR)}.\n` +
        'Drop your Blender (Blosm) export as public/models/blosm/bangsaen_blosm.glb and run this command again.',
    );
    return;
  }

  const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  let optimizedCount = 0;

  for (const fileName of glbFiles) {
    const inputPath = path.join(BLOSM_DIR, fileName);
    const tmpPath = path.join(BLOSM_DIR, `${fileName}.tmp.glb`);
    const beforeSize = fs.statSync(inputPath).size;

    console.log(
      `\n[optimize:blosm] Optimizing ${fileName} (${formatMB(beforeSize)}) -> max ${textureSize}px WebP + Draco ...`,
    );

    const args = [
      '--yes',
      '@gltf-transform/cli',
      'optimize',
      inputPath,
      tmpPath,
      '--texture-compress',
      'webp',
      '--texture-size',
      String(textureSize),
      '--compress',
      'draco',
      '--simplify',
      'false',
    ];

    const result = spawnSync(npxCmd, args, {
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });

    if (result.status !== 0 || !fs.existsSync(tmpPath)) {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      console.error(`[optimize:blosm] Failed to optimize ${fileName} (exit ${result.status ?? 'unknown'}).`);
      process.exitCode = 1;
      continue;
    }

    const afterSize = fs.statSync(tmpPath).size;
    fs.renameSync(tmpPath, inputPath);
    const savings = beforeSize > 0 ? (((beforeSize - afterSize) / beforeSize) * 100).toFixed(1) : '0.0';
    console.log(
      `[optimize:blosm] Done: ${fileName} ${formatMB(beforeSize)} -> ${formatMB(afterSize)} (${savings}% smaller)`,
    );
    optimizedCount++;
  }

  console.log(`\n[optimize:blosm] Completed ${optimizedCount}/${glbFiles.length} file(s).`);
}

main();
