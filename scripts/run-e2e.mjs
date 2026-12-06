#!/usr/bin/env node
/**
 * End-to-end check of the editor through the real UI (apps/desktop/src/main/dev-capture.ts):
 * builds the app, imports fixtures, makes shorts, plays and exports them, then checks
 * capture-report.json:
 *
 * - golden frame: the paused preview and the exported frame at the same time match;
 * - exports have H.264 video + AAC audio and the expected duration;
 * - 1-hour A/V sync (podcast_1h_sync.mp4): three 30–60 s shorts from the start, middle and end of
 *   the hour; flashes and beeps line up in every export, and the preview keeps up while playing;
 * - golden frames: every effect, transition and text style matches its reference in tests/golden
 *   (missing references are created; check them by eye in bench-results/e2e/golden-review).
 *
 * Usage: node scripts/run-e2e.mjs [--skip-build] [--skip-sync] [--golden-only] [--update-golden]
 * Screenshots and the report go to bench-results/e2e/.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const electronPath = require('electron');
const outDir = join(root, 'bench-results', 'e2e');
const fixtures = join(root, 'fixtures');
const goldenOnly = process.argv.includes('--golden-only');
const skipSync = goldenOnly || process.argv.includes('--skip-sync');

/** Thresholds. */
const MAX_GOLDEN_DIFF = 6; // mean absolute difference, 0..255, at 64 px wide
const MAX_SYNC_MS = 34; // one frame at 30 fps
const MAX_DURATION_ERROR = 0.1; // seconds
const MAX_PREVIEW_LATE_SHARE = 0.05; // frames shown later than one frame behind the audio clock
const MAX_CUT_GAP_MS = 4; // the 3 ms edge fades meet at a cut: a brief dip, never a dropout

const media = ['bench_a.mp4', 'rotated_phone.mp4', 'tone.mp3'].map((f) => join(fixtures, f));
const sync = join(fixtures, 'podcast_1h_sync.mp4');
const missing = goldenOnly ? [] : [...media, ...(skipSync ? [] : [sync])].filter((f) => !existsSync(f));
if (missing.length) {
  console.error(`Missing fixtures: ${missing.map((f) => f.split(/[\\/]/).pop()).join(', ')}. Run \`npm run fixtures\` first.`);
  process.exit(1);
}

if (!process.argv.includes('--skip-build')) {
  const build = spawnSync('npm', ['run', 'build', '-w', '@clipper/desktop'], { cwd: root, stdio: 'inherit', shell: true });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

rmSync(outDir, { recursive: true, force: true });
const env = {
  ...process.env,
  CLIPPER_CAPTURE: outDir,
  CLIPPER_CAPTURE_MEDIA: media.join(','),
  CLIPPER_GOLDEN_DIR: join(root, 'tests', 'golden'),
};
if (process.argv.includes('--update-golden')) env.CLIPPER_GOLDEN_UPDATE = '1';
if (goldenOnly) env.CLIPPER_CAPTURE_ONLY = 'golden';
if (!skipSync) env.CLIPPER_CAPTURE_SYNC = sync;
else delete env.CLIPPER_CAPTURE_SYNC;

const code = await new Promise((resolve) => {
  const child = spawn(electronPath, [join(root, 'apps/desktop')], { cwd: root, env, stdio: ['ignore', 'inherit', 'inherit'] });
  const timeout = setTimeout(() => child.kill(), 30 * 60_000);
  child.on('exit', (c) => {
    clearTimeout(timeout);
    resolve(c ?? 1);
  });
});

const reportPath = join(outDir, 'capture-report.json');
if (!existsSync(reportPath)) {
  console.error(`No report (electron exited with ${code}).`);
  process.exit(1);
}
const report = JSON.parse(readFileSync(reportPath, 'utf8'));
const failures = [];
const lines = [];
const check = (ok, text) => {
  lines.push(`${ok ? 'PASS' : 'FAIL'}  ${text}`);
  if (!ok) failures.push(text);
};

check(report.ok, `capture run finished${report.error ? `: ${report.error}` : ''}`);
const g = report.goldenFrames;
if (g) {
  const failedNames = g.failed.map((f) => `${f.name} (${f.diff})`).join(', ');
  check(
    g.failed.length === 0,
    `golden frames: ${g.total} rendered, ${g.created.length} new reference(s), max diff ${g.maxDiff}/255 (limit ${g.limit})${failedNames ? `; differ: ${failedNames}` : ''}`,
  );
} else check(false, 'golden frames: not rendered');
if (goldenOnly) {
  console.log(`\n${lines.join('\n')}\n\nGolden frames: ${join(outDir, 'golden-review')}`);
  process.exit(failures.length ? 1 : 0);
}
if (report.golden)
  check(
    report.golden.meanAbsDiff <= MAX_GOLDEN_DIFF,
    `golden frame: preview vs export differ by ${report.golden.meanAbsDiff}/255 (max ${MAX_GOLDEN_DIFF})`,
  );
else check(false, 'golden frame: not measured');

/** The first 10 ms must carry sound (≥ half the level that follows), not a silent gap. */
const startsWithSound = (peaks) => {
  if (!peaks?.length) return false;
  const head = peaks.slice(0, 5).reduce((a, b) => a + b, 0) / 5;
  const rest = peaks.slice(5).reduce((a, b) => a + b, 0) / Math.max(1, peaks.length - 5);
  return rest > 0 && head >= rest / 2;
};
const a = report.audioStart;
if (a) {
  const fmt = (p) => (p ? p.slice(0, 6).join(' ') : 'n/a');
  check(startsWithSound(a.mix), `audio mix has sound from the first ms (first 12 ms peaks: ${fmt(a.mix)})`);
  check(startsWithSound(a.export), `exported audio has sound from the first ms (first 12 ms peaks: ${fmt(a.export)})`);
} else check(false, 'audio start: not measured');

if (report.denoise)
  check(
    !report.denoise.error,
    `noise reduction: cleaned copy ready in ${report.denoise.ms} ms${report.denoise.error ? ` (${report.denoise.error})` : ''}`,
  );
else check(false, 'noise reduction: not run');

if (report.transitions !== undefined)
  check(
    report.transitions === 2 && report.markers === 2,
    `Ctrl+D added ${report.transitions} transition(s) (want 2: dissolve + cross-fade); ${report.markers} marker(s)`,
  );
else check(false, 'transitions and markers: not run');

if (report.style)
  check(
    report.style.texts >= 1 && report.style.effects >= 1 && report.style.music >= 1,
    `style: ${report.style.texts} text item(s), ${report.style.effects} effect(s), ${report.style.music} music clip(s) on the styled short`,
  );
else check(false, 'style (text + effects): not run');

if (report.cutGapMs !== undefined)
  check(report.cutGapMs <= MAX_CUT_GAP_MS, `jump cut: longest near-silence at the cut ${report.cutGapMs} ms (max ${MAX_CUT_GAP_MS})`);
else check(false, 'jump cut: not measured');

const expected = {
  first: 6,
  cut: 6,
  denoised: 6,
  styled: 6,
  'sync-start (10-45 s)': 35,
  'sync-middle (1800-1840 s)': 40,
  'sync-end (3540-3595 s)': 55,
};
for (const e of report.exports ?? []) {
  const want = expected[e.short];
  const hasAv = e.streams.some((s) => s.startsWith('video:h264')) && e.streams.some((s) => s.startsWith('audio:aac'));
  check(hasAv, `${e.short}: streams ${e.streams.join(', ')}`);
  if (want !== undefined)
    check(
      Math.abs((e.durationSec ?? 0) - want) <= MAX_DURATION_ERROR,
      `${e.short}: duration ${e.durationSec?.toFixed(3)} s (want ${want} s) · ${e.elapsedText}`,
    );
  // Loudness normalization (on by default): the tone fixtures land on -14 LUFS. The sync shorts are
  // mostly silence with short beeps, so their true peak, not loudness, sets the gain: not checked.
  if (!e.sync)
    check(
      e.loudness !== null && Math.abs(e.loudness - -14) <= 1,
      `${e.short}: loudness ${e.loudness?.toFixed(1) ?? 'n/a'} LUFS (want -14 ± 1)`,
    );
  if (e.sync) {
    const s = e.sync;
    const enough = s.pairs >= Math.floor((want ?? 30) / 5);
    check(
      enough && s.maxAbsOffsetMs <= MAX_SYNC_MS,
      `${e.short}: A/V offset mean ${s.meanOffsetMs} ms, max ${s.maxAbsOffsetMs} ms over ${s.pairs} flash/beep pairs`,
    );
  }
}
if (!skipSync) {
  check((report.exports ?? []).filter((e) => e.sync).length === 3, 'three shorts cut from the 1-hour file and exported');
  for (const [which, s] of Object.entries(report.previewSync ?? {})) {
    const share = s.frames ? s.lateFrames / s.frames : 1;
    check(
      s.frames > 60 && share <= MAX_PREVIEW_LATE_SHARE,
      `preview sync (${which} of the hour): frame trails audio by ${s.meanLagMs.toFixed(1)} ms mean, ${s.maxLagMs.toFixed(1)} ms max; ${s.lateFrames}/${s.frames} late`,
    );
  }
}

console.log(`\n${lines.join('\n')}\n\nScreenshots and report: ${outDir}`);
process.exit(failures.length ? 1 : 0);
