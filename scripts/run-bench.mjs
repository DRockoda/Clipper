#!/usr/bin/env node
/**
 * Stage 0 benchmarks: builds the desktop app, then runs it in bench mode once per GPU setting
 * (default, then forced low-power GPU) and prints a summary. Reports land in bench-results/.
 *
 *   npm run bench                       # all tests, default + low-power GPU
 *   npm run bench -- --gpu=default      # one GPU mode
 *   npm run bench -- --tests=playback   # subset
 *   npm run bench -- --no-build         # reuse the last build
 *   npm run bench -- --export-seconds=60 --playback-seconds=15
 *
 * Needs `npm run fixtures` first (bench_a/b/c and the 10-minute file).
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'apps/desktop/package.json'));
const electronPath = require('electron');

const args = process.argv.slice(2);
const opt = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const tests = opt('tests', 'playback,seek,export');
const gpuModes = opt('gpu', 'default,low').split(',');
const playbackSeconds = opt('playback-seconds', '15');
const exportSeconds = opt('export-seconds', '60');
const outDir = join(root, 'bench-results');

const fixtures = join(root, 'fixtures');
const layers = ['bench_a.mp4', 'bench_b.mp4', 'bench_c_portrait.mp4'].map((f) => join(fixtures, f));
const seekMedia = join(fixtures, 'long_10min_gop4s.mp4');
const missing = [...layers, seekMedia].filter((f) => !existsSync(f));
if (missing.length) {
  console.error(`Missing fixtures:\n  ${missing.join('\n  ')}\nRun "npm run fixtures" first.`);
  process.exit(1);
}

if (!args.includes('--no-build')) {
  console.log('Building the desktop app…');
  const build = spawnSync('npm', ['run', 'build', '-w', '@clipper/desktop'], { cwd: root, stdio: 'inherit', shell: true });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

function runOnce(gpu) {
  return new Promise((resolvePromise, reject) => {
    const label = gpu;
    const child = spawn(
      electronPath,
      [
        join(root, 'apps/desktop'),
        `--bench=${tests}`,
        `--bench-media=${layers.join(',')}`,
        `--bench-seek-media=${seekMedia}`,
        `--bench-out=${outDir}`,
        `--bench-label=${label}`,
        `--bench-gpu=${gpu}`,
        `--bench-playback-seconds=${playbackSeconds}`,
        `--bench-export-seconds=${exportSeconds}`,
      ],
      { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] },
    );
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error(`bench (${gpu}) timed out`));
    }, 15 * 60_000);
    child.on('exit', (code) => {
      clearTimeout(timeout);
      const file = join(outDir, `bench-${label}.json`);
      if (code !== 0 || !existsSync(file)) reject(new Error(`bench (${gpu}) exited with ${code}`));
      else resolvePromise(JSON.parse(readFileSync(file, 'utf8')));
    });
  });
}

const rows = [];
for (const gpu of gpuModes) {
  console.log(`\n▶ Running benchmarks (GPU: ${gpu})…`);
  try {
    const report = await runOnce(gpu);
    const r = report.result ?? {};
    const active = report.gpu?.devices?.find((d) => d.active)?.description ?? '?';
    rows.push({
      gpu,
      device: active,
      'play 3L fps': r.playback?.videoFps,
      'play 3L drop%': r.playback?.droppedPercent,
      'play 1L fps': r.playbackSingle?.videoFps,
      'play 1L drop%': r.playbackSingle?.droppedPercent,
      'seek p50 ms': r.seek?.p50Ms,
      'seek p95 ms': r.seek?.p95Ms,
      'export ×RT': r.export?.realtimeFactor,
      'hw enc': r.export?.hardwareEncoder,
      errors: (r.errors ?? []).length,
    });
    if (r.errors?.length) console.warn(`  errors: ${r.errors.join(' | ')}`);
  } catch (e) {
    console.error(`  ${e.message}`);
    rows.push({ gpu, errors: 1 });
  }
}
console.log('\nSummary (details in bench-results/):');
console.table(rows);
