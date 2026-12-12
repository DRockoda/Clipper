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
 * - link import (opt-in, uses the network): --link[=<url>] pastes a YouTube link (default: Big Buck
 *   Bunny, CC BY), downloads a 20-second section at 720p and checks it lands in the project;
 *   --link-only runs just that.
 *
 * - templates (v0.6): --templates-only runs just the template gallery, profile, three-shorts-by-swapping-media,
 *   replace media, .clipprofile round trip and shortcut remap checks.
 *
 * - masks (v0.5): --masks-only runs just the mask checks: an ellipse drawn with the mouse, a point dragged, a blur limited to
 *   the mask that follows by keyframes (measured in rendered frames), Delete/Escape, copy to a new layer, undo and export.
 *
 * - frames and text (v0.10): --frames-only runs just the window-shape checks (a picture-in-picture window dragged anywhere, stretched
 *   by an edge, rounded with the round handle up to a circle, Reset frame, background fills), text templates added straight to the
 *   timeline without video and dragged on the preview, and custom text in a bundled font, italic and underlined.
 *
 * - import (progress and cancel): --import-only runs just the import checks: a percentage that only goes up, cancelling a waiting
 *   file, the running one and all that are left, and that cancelled files leave nothing in the project or the cache.
 *
 * Usage: node scripts/run-e2e.mjs [--skip-build] [--templates-only] [--masks-only] [--music-only] [--frames-only] [--skip-sync] [--golden-only] [--update-golden] [--link[=<url>]] [--link-only]
 * Screenshots and the report go to bench-results/e2e/.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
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
const linkOnly = process.argv.includes('--link-only');
const templatesOnly = process.argv.includes('--templates-only');
const masksOnly = process.argv.includes('--masks-only');
const musicOnly = process.argv.includes('--music-only');
const framesOnly = process.argv.includes('--frames-only');
const importOnly = process.argv.includes('--import-only');
const uiOnly = process.argv.includes('--ui-only');
const linkArg = process.argv.find((a) => a === '--link' || a.startsWith('--link='));
const link = linkArg || linkOnly ? linkArg?.split('=').slice(1).join('=') || 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' : null;
const skipSync =
  goldenOnly ||
  linkOnly ||
  templatesOnly ||
  masksOnly ||
  musicOnly ||
  framesOnly ||
  importOnly ||
  uiOnly ||
  process.argv.includes('--skip-sync');

/** Thresholds. */
const MAX_GOLDEN_DIFF = 6; // mean absolute difference, 0..255, at 64 px wide
const MAX_SYNC_MS = 34; // one frame at 30 fps
const MAX_DURATION_ERROR = 0.1; // seconds
const MAX_PREVIEW_LATE_SHARE = 0.05; // frames shown later than one frame behind the audio clock
const MAX_CUT_GAP_MS = 4; // the 3 ms edge fades meet at a cut: a brief dip, never a dropout

const media = ['bench_a.mp4', 'rotated_phone.mp4', 'tone.mp3', 'podcast_two_speakers.mp4'].map((f) => join(fixtures, f));
const sync = join(fixtures, 'podcast_1h_sync.mp4');
const missing = goldenOnly || linkOnly ? [] : [...media, ...(skipSync ? [] : [sync])].filter((f) => !existsSync(f));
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
if (linkOnly) env.CLIPPER_CAPTURE_ONLY = 'link';
if (templatesOnly) env.CLIPPER_CAPTURE_ONLY = 'templates';
if (masksOnly) env.CLIPPER_CAPTURE_ONLY = 'masks';
if (musicOnly) env.CLIPPER_CAPTURE_ONLY = 'music';
if (framesOnly) env.CLIPPER_CAPTURE_ONLY = 'frames';
if (importOnly) env.CLIPPER_CAPTURE_ONLY = 'import';
if (uiOnly) env.CLIPPER_CAPTURE_ONLY = 'ui';
if (link) env.CLIPPER_CAPTURE_LINK = link;
else delete env.CLIPPER_CAPTURE_LINK;
if (!skipSync) env.CLIPPER_CAPTURE_SYNC = sync;
else delete env.CLIPPER_CAPTURE_SYNC;

/**
 * A stand-in for the hosted content manifest: one good pack, one whose checksum doesn't match and
 * one on another server. The app should install only the first.
 */
function startContentServer() {
  const cube = ['LUT_3D_SIZE 2', '1 1 1', '0 1 1', '1 0 1', '0 0 1', '1 1 0', '0 1 0', '1 0 0', '0 0 0'].join('\n');
  const pack = (id, extra) => JSON.stringify({ format: 1, id, name: id, version: 2, minAppVersion: '0.0.1', ...extra });
  const good = pack('e2e-pack', {
    looks: [{ id: 'e2e-look', name: 'E2E invert', cube }],
    textPresets: [
      { id: 'e2e-title', name: 'E2E title', category: 'hook', content: 'E2E', style: {}, placement: 'center', duration: 1_000_000 },
    ],
  });
  const bad = pack('e2e-bad', {});
  const entry = (id, body, url, sha = createHash('sha256').update(body).digest('hex')) => ({
    id,
    name: id,
    version: 2,
    minAppVersion: '0.0.1',
    size: Buffer.byteLength(body),
    sha256: sha,
    url,
  });
  const files = new Map([
    ['/packs/e2e-pack.json', good],
    ['/packs/e2e-bad.json', bad],
  ]);
  files.set(
    '/content-manifest.json',
    JSON.stringify({
      format: 1,
      packs: [
        entry('e2e-pack', good, 'packs/e2e-pack.json'),
        entry('e2e-bad', bad, 'packs/e2e-bad.json', '0'.repeat(64)),
        entry('e2e-offsite', good, 'http://localhost:9/packs/e2e-pack.json'),
      ],
    }),
  );
  const requests = [];
  const server = createServer((req, res) => {
    requests.push({ url: req.url, ua: req.headers['user-agent'] ?? '' });
    const body = files.get(req.url ?? '');
    res.writeHead(body ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(body ?? '');
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, requests, url: `http://127.0.0.1:${server.address().port}/content-manifest.json` }),
    ),
  );
}
/**
 * A stand-in for Openverse: ten tracks per search with mixed licences and lengths, a waveform, the audio file
 * (fixtures/tone.mp3) and a 429 for the search "ratelimit". Every request is logged so the run can check what
 * the app asked for.
 */
function startMusicServer() {
  const tone = readFileSync(join(fixtures, 'tone.mp3'));
  const requests = [];
  const uuid = (prefix, n) => `${prefix}-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const licences = [
    ['cc0', '1.0'],
    ['by', '4.0'],
    ['by-sa', '4.0'],
    ['by-nc', '4.0'],
    ['by-nd', '4.0'],
  ];
  const lengths = [6000, 45000, 200000, 20000, 90000];
  let origin = '';
  const tracks = (sfx, q) =>
    Array.from({ length: 10 }, (_, i) => {
      const id = uuid(sfx ? 'bbbbbbbb' : 'aaaaaaaa', i + 1);
      const [license, version] = licences[i % licences.length];
      return {
        id,
        title: `${sfx ? 'Effect' : 'Track'} ${i + 1} (${q})`,
        creator: `Artist ${i + 1}`,
        creator_url: `https://example.org/artist/${i + 1}`,
        url: `${origin}/files/${id}.mp3`,
        license,
        license_version: version,
        license_url: `https://creativecommons.org/licenses/${license}/${version}/`,
        source: sfx ? 'freesound' : 'jamendo',
        foreign_landing_url: `https://example.org/track/${id}`,
        duration: lengths[i % lengths.length],
        genres: ['pop'],
        mature: false,
      };
    });
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    requests.push({ path: url.pathname, query: url.search });
    const json = (status, body, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === '/v1/audio/') {
      const q = url.searchParams.get('q') ?? '';
      if (q === 'ratelimit') return json(429, { detail: 'Request was throttled.' }, { 'Retry-After': '30' });
      const results = tracks(url.searchParams.get('source') === 'freesound', q);
      return json(200, { result_count: results.length, page_count: 1, page_size: 20, page: 1, results });
    }
    // The trending chart (Audius): twenty songs, most with no licence, every fourth under CC BY.
    if (url.pathname === '/audius/v1/tracks/trending' || url.pathname === '/audius/v1/tracks/search') {
      const q = url.searchParams.get('query') ?? '';
      if (q === 'ratelimit') return json(429, {}, { 'Retry-After': '30' });
      const mode = url.pathname.endsWith('search')
        ? url.searchParams.get('sort_method') === 'recent'
          ? 'newest'
          : `search ${q}`
        : `chart ${url.searchParams.get('time')}`;
      const genre = url.searchParams.get('genre') ?? 'Electronic';
      const data = Array.from({ length: 20 }, (_, i) => {
        const n = i + 1;
        const id = `T${String(n).padStart(3, '0')}`;
        return {
          id,
          title: `Hit ${n} (${mode})`,
          duration: 100 + n,
          genre,
          license: n % 4 === 0 ? 'Attribution CC BY' : n % 2 ? null : 'All rights reserved',
          permalink: `/artist${n}/hit-${n}`,
          release_date: '2026-12-01T00:00:00Z',
          is_streamable: true,
          is_available: true,
          is_unlisted: false,
          is_delete: false,
          is_stream_gated: false,
          user: { name: `Artist ${n}`, handle: `artist${n}` },
        };
      });
      // The newest list also holds a release that is scheduled for next year: it must not be shown.
      if (mode === 'newest') data.unshift({ ...data[0], id: 'FUT001', title: 'Not out yet', release_date: '2027-05-16T05:00:00Z' });
      return json(200, { data });
    }
    if (/^\/audius\/v1\/tracks\/[A-Za-z0-9]{3,16}\/stream$/.test(url.pathname)) {
      res.writeHead(302, { Location: `${origin}/audiofile/${url.pathname.split('/')[4]}.mp3` });
      return res.end();
    }
    if (/^\/audiofile\/[A-Za-z0-9]{3,16}\.mp3$/.test(url.pathname)) {
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': tone.length });
      return res.end(tone);
    }
    if (/^\/v1\/audio\/[0-9a-f-]{36}\/waveform\/$/.test(url.pathname))
      return json(200, { points: Array.from({ length: 200 }, (_, i) => Math.abs(Math.sin(i / 9))) });
    if (/^\/files\/[0-9a-f-]{36}\.mp3$/.test(url.pathname)) {
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': tone.length });
      return res.end(tone);
    }
    json(404, {});
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      origin = `http://127.0.0.1:${server.address().port}`;
      resolve({ server, requests, url: `${origin}/v1` });
    }),
  );
}
const content = goldenOnly || linkOnly ? null : await startContentServer();
const musicServer = goldenOnly || linkOnly ? null : await startMusicServer();
if (musicServer) {
  env.CLIPPER_OPENVERSE_URL = musicServer.url;
  env.CLIPPER_AUDIUS_URL = `${musicServer.url.replace(/\/v1$/, '')}/audius/v1`;
} else {
  delete env.CLIPPER_OPENVERSE_URL;
  delete env.CLIPPER_AUDIUS_URL;
}
if (content) env.CLIPPER_CONTENT_MANIFEST = content.url;
else delete env.CLIPPER_CONTENT_MANIFEST;

const code = await new Promise((resolve) => {
  const child = spawn(electronPath, [join(root, 'apps/desktop')], { cwd: root, env, stdio: ['ignore', 'inherit', 'inherit'] });
  const timeout = setTimeout(() => child.kill(), 30 * 60_000);
  child.on('exit', (c) => {
    clearTimeout(timeout);
    resolve(c ?? 1);
  });
});

content?.server.close();
musicServer?.server.close();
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

/** v0.5: masks drawn with the mouse, a blur that follows by keyframes, delete/escape, pop-out, export. */
function checkMasks() {
  const m = report.masks;
  if (!m) return check(false, 'masks: not run');
  check(m.inspector === true, 'masks: Properties has the Masks section and its tools');
  check(
    m.drawn?.length === 1 && m.drawn[0].shape === 'ellipse' && m.drawn[0].points >= 4,
    `masks: an ellipse drawn with the mouse on the preview (${JSON.stringify(m.drawn)})`,
  );
  check(m.pointDragMoved === true, 'masks: dragging a point with the mouse reshapes the outline');
  const e = m.blurEarly;
  const l = m.blurLate;
  check(
    e?.share > 0.03 && e.share < 0.45 && l?.share > 0.03 && l.share < 0.45,
    `masks: the blur and desaturation are limited to the inside of the mask (${Math.round((e?.share ?? 0) * 100)} % and ${Math.round((l?.share ?? 0) * 100)} % of the frame affected)`,
  );
  check(
    e?.x >= 0 && l?.x - e?.x > 0.15,
    `masks: the keyframed mask carries the effect across the frame (centre x ${e?.x?.toFixed(2)} to ${l?.x?.toFixed(2)})`,
  );
  const d = m.delete;
  check(
    d?.before === 2 && d.after === 1 && d.clips === 1,
    `masks: Delete removes the mask, not the clip (${d?.before} to ${d?.after} masks, ${d?.clips} clip)`,
  );
  check(m.escLeaves === true, 'masks: Escape leaves mask editing');
  const p = m.popOut ?? [];
  const popped = p.find((c) => c.effects.includes('punch-in') && c.effects.includes('outline') && c.effects.includes('drop-shadow'));
  check(
    p.length === 2 && popped?.masks === 1,
    `masks: the masked area is copied to a new layer with zoom, outline and shadow (${JSON.stringify(p.map((c) => c.effects))})`,
  );
  check(
    m.popSpot?.share > 0 && m.popSpot.share < 0.4,
    `masks: the new layer is the one colourful, sharp area over the greyed clip (${Math.round((m.popSpot?.share ?? 0) * 100)} % of the frame)`,
  );
  check(m.undoClips === 1, `masks: undo takes the new layer away (${m.undoClips} clip)`);
  const x = m.export;
  check(
    x?.clips === 2 && Math.abs((x.durationSec ?? 0) - 6) <= MAX_DURATION_ERROR && x.streams.some((s) => s.startsWith('video')),
    `masks: the short exports with both layers (${x?.durationSec?.toFixed(2)} s)`,
  );
}

/** Importing: a percentage that only goes up, and cancelling. */
function checkImport() {
  const m = report.import;
  if (!m) return check(false, 'import: not run');
  const p = m.progress;
  check(
    p?.samples >= 3 && p.increasing && p.last >= 40 && /%/.test(p.status ?? ''),
    `import: a converting file shows a percentage that only goes up (${p?.samples} readings, ${p?.first}% to ${p?.last}%; "${p?.status}")`,
  );
  check(
    p?.waiting?.length === 2 && p.waiting.every((t) => t === 'Waiting') && /3 files/.test(p.summary ?? ''),
    `import: the files behind it say Waiting and a summary counts them ("${p?.summary}")`,
  );
  check(
    JSON.stringify(m.cancelWaiting?.rowsLeft) === JSON.stringify(['slow-a.mpg', 'slow-b.mpg']),
    'import: a file that is waiting can be cancelled and leaves the list',
  );
  const r = m.cancelRunning;
  check(
    r?.cancellingText === 'Cancelling…' || r?.cancellingText === undefined,
    `import: the file being converted shows that it is stopping ("${r?.cancellingText}") and leaves the list`,
  );
  check(/%/.test(r?.next ?? ''), `import: the next file carries on after a cancel (${r?.next})`);
  const a = m.afterFirst;
  check(
    JSON.stringify(a?.added) === JSON.stringify(['slow-b.mpg']) && a.cacheFoldersAdded === 1,
    `import: only the file that finished is in the project and the cache (${a?.added?.join(', ')}; ${a?.cacheFoldersAdded} cache folder)`,
  );
  const c = m.cancelAll;
  check(
    c?.added?.length === 0 && c.pendingLeft === 0 && c.cacheFoldersAdded === 1,
    `import: "Cancel all" adds nothing and leaves nothing behind (${c?.added?.length} added, ${c?.cacheFoldersAdded} cache folder total)`,
  );
}

/** v0.10: window shapes, text templates straight on the timeline, custom text. */
function checkFrames() {
  const m = report.frames;
  if (!m) return check(false, 'frames: not run');
  check(
    m.start?.mode === 'pip' &&
      m.start.p.pipX === null &&
      m.start.p.pipAspect === 1 &&
      Math.abs(m.start.w - m.start.h) < 1 &&
      m.start.shape === 'square',
    'frames: a picture-in-picture window starts as a square with square corners in its corner',
  );
  check(
    m.handles?.handles === 4 && m.handles.radius === 0,
    `frames: the selected window has 4 corner handles to resize it (no edge handles) and no round handle on the canvas (${m.handles?.handles} + ${m.handles?.radius})`,
  );
  check(
    m.moved?.pipX !== null && m.moved?.pipY !== null && m.moved.mode === 'pip',
    `frames: dragging the window leaves it where it is dropped, still picture-in-picture (x ${m.moved?.pipX?.toFixed(2)}, y ${m.moved?.pipY?.toFixed(2)})`,
  );
  const e = m.edge;
  check(
    e && e.edgeHandles === 0 && e.after.w > e.before.w + 4 && Math.abs(e.after.w / e.after.h - e.before.w / e.before.h) < 0.03,
    `frames: a corner handle resizes the window and keeps its shape, and no edge can be pulled (${Math.round(e?.before.w)}×${Math.round(e?.before.h)} to ${Math.round(e?.after.w)}×${Math.round(e?.after.h)})`,
  );
  const r = m.radius;
  check(
    r && r.first > 1 && r.first < r.max - 1,
    `frames: the round handle rounds the corners a little (${r?.first?.toFixed(0)} of at most ${r?.max?.toFixed(0)} px)`,
  );
  check(
    r && Math.abs(r.all - r.max) <= 0.6 && Math.abs(r.pip - r.max) <= 0.6,
    `frames: dragged all the way the corners stop at half the shorter side (${r?.all?.toFixed(0)} px)`,
  );
  check(
    m.snap?.shown === true && m.snap.pipX === null && m.snap.pipY === null,
    'frames: "Snap to corner" appears after a free move and puts the window back',
  );
  check(
    m.reset?.shown === true &&
      m.reset.movedBefore === true &&
      m.reset.pipX === null &&
      Math.abs(m.reset.pipSize - 0.38) < 1e-6 &&
      m.reset.radius === 0 &&
      m.reset.mode === 'pip',
    'frames: "Reset" puts a moved and rounded picture-in-picture window back in its corner with its default look',
  );
  check(
    JSON.stringify(m.backgrounds) === JSON.stringify(['color:color', 'gradient:gradient', 'blur:blur']),
    `frames: the rest of the canvas can be a colour, a gradient or blur (${m.backgrounds?.join(', ')})`,
  );
  check(
    m.presetShaped?.before === 'stack' && m.presetShaped.after === 'custom' && m.presetShaped.radius > 0,
    'frames: shaping a window of a preset layout turns it into a custom layout',
  );
  const ct = m.content;
  check(
    ct?.editing === true &&
      ct.handles === 0 &&
      ct.zoomHandles === 4 &&
      ct.bar === true &&
      ct.okButton === false &&
      ct.scrim === true &&
      ct.dotOffset >= 10 &&
      ct.srcMoved === true &&
      ct.dstSame === true &&
      ct.zoomedIn === true &&
      ct.ended === true &&
      ct.handlesBack === 4 &&
      ct.windowMovesAgain === true &&
      ct.srcKept === true,
    `frames: double-click positions the video inside the window (move, zoom with dots off the corners, the hidden part greyed), no OK button, clicking away sets it and then a drag moves the whole window (${JSON.stringify(ct)})`,
  );
  check(
    m.drawAway?.before === true && m.drawAway.done === true && m.drawAway.after === false,
    `frames: the draw-speakers screen has a floating Done drawing button and clicking away finishes it too (${JSON.stringify(m.drawAway)})`,
  );
  const et = m.edgeTransitions;
  check(
    et && et.edge === 'in' && et.alignment === 'start' && et.spanShown === true && et.edgeCount.join(',') === 'in,out',
    `frames: a transition can be put on the free start and end of a clip, and shows on the timeline (${JSON.stringify(et)})`,
  );
  const nl = m.newLayer;
  check(
    nl &&
      nl.shown.layer &&
      !nl.shown.sound &&
      !nl.onRow.sound &&
      nl.after.video === nl.before.video + 1 &&
      nl.after.audio === nl.before.audio + 1 &&
      nl.after.topItems === 1 &&
      nl.after.lastAudioItems === 1 &&
      nl.ghostGone &&
      !nl.after.mixed,
    `frames: dragging media shows one new row only, and the drop fills a new picture row and a new sound row without mixing them (${JSON.stringify(nl)})`,
  );
  const sc = m.sourceCircle;
  check(
    sc && sc.shape === 'circle' && Math.abs(sc.srcAspect - 1) < 0.01,
    `frames: pulling the round dot all the way on a frame of any shape makes a perfect circle (${JSON.stringify(sc)})`,
  );
  const ci = m.circle;
  check(
    ci && ci.handles === 4 && ci.edges === 0 && Math.abs(ci.ratioAfter - ci.ratioBefore) < 0.02 && ci.shapeAfter === 'circle',
    `frames: a circle window shows only its corner handles and keeps its shape when resized (${JSON.stringify(ci)})`,
  );
  const ou = m.outside;
  check(
    ou &&
      ou.outsideHit === 'nw' &&
      ou.afterWhite.selected === 0 &&
      ou.afterWhite.canvas === true &&
      ou.afterWhite.fill === true &&
      ou.fillColour === 'color' &&
      ou.fillBlur === 'blur' &&
      ou.hasCrop === false,
    `frames: a window's handles show outside the canvas, a click on the empty space opens the canvas settings, and their fill (blur or colour) reaches the layout's background (${JSON.stringify(ou)})`,
  );
  const cu = m.cutThenUnframe;
  check(
    cu && cu.clips === 3 && cu.layouts === 0 && cu.framed === false && cu.fits.length === 1 && cu.fits[0] === 'fill',
    `frames: clips cut after a preset went on lose its window when it is taken off, and the fill reaches every part (${JSON.stringify(cu)})`,
  );
  const ly = m.layers;
  check(
    ly &&
      ly.under.hit === 'nw' &&
      ly.moved3.length === 4 &&
      ly.moved3[1] === ly.stackBefore[3] &&
      ly.moved3[2] === ly.stackBefore[1] &&
      ly.moved3[3] === ly.stackBefore[2] &&
      ly.mainFixed === true &&
      ly.toMainSame === true &&
      ly.reorderMode === 'custom',
    `frames: the selected window's corner handles sit above the windows, and a window dragged in the list moves up or down the stack while the main window stays first (${JSON.stringify(ly)})`,
  );
  const ss = m.sourceShapes;
  check(
    ss &&
      ss.buttons === 0 &&
      ss.handles === 8 &&
      ss.dot === 1 &&
      Math.abs(ss.wider.w / ss.wider.h - ss.before.w / ss.before.h) > 0.02 &&
      Math.abs(ss.edge.h - ss.edge.before.h) > 2 &&
      ss.altCentred === true &&
      ss.shiftRatio === true,
    `frames: on the draw-speakers screen the corners and edges resize the frame freely (Alt from the centre, Shift keeps the shape), a dot rounds it and there are no shape buttons (${JSON.stringify(ss)})`,
  );
  const mf = m.mainFit;
  check(
    mf && mf.width > 0.99 && mf.height < 0.9 && Math.abs(mf.bottom - 1) < 1e-6 && mf.mode === 'custom' && mf.base === 'pip',
    `frames: the main picture reshaped to a wide rectangle is fitted into the canvas, at the bottom, the background fills the rest (${JSON.stringify(mf)})`,
  );
  check(
    m.presetReset?.mode === 'stack' && m.presetReset.radius === 0,
    'frames: resetting the shaped window makes it the 2 stacked layout again',
  );
  const q = m.quote;
  check(
    q?.kind === 'quote' && q.dialog === false && q.textAdded === 1 && q.videosAdded === 0 && q.slot === null,
    `frames: a text template is added to the timeline with one click, no dialog and no video (${q?.textAdded} text, ${q?.videosAdded} video added)`,
  );
  const k = m.cardClick;
  check(
    k?.textAdded === 1 && k.dialog === false && k.kind === 'versus',
    'frames: clicking the picture of a text template adds it straight to the timeline too',
  );
  check(
    (m.cardTiles ?? []).length >= 8 && m.galleryHasText === false,
    `frames: the cards and stories are tiles in the Graphics tab (${(m.cardTiles ?? []).length}) and no longer in the template gallery`,
  );
  const t = m.tweet;
  check(
    t?.clicked === true && t.kind === 'tweet' && t.dialog === false && t.textAdded === 1 && t.videosAdded === 0,
    'frames: "Text only" on a template that needs video adds just its text over the clip',
  );
  check(
    m.dragText && (Math.abs(m.dragText.after.x - m.dragText.before.x) > 0.01 || Math.abs(m.dragText.after.y - m.dragText.before.y) > 0.01),
    `frames: the added text is dragged around the preview (${JSON.stringify(m.dragText?.before)} to ${JSON.stringify(m.dragText?.after)})`,
  );
  const c = m.custom;
  check(c?.added === 1 && c.content === 'Your text', 'frames: "Custom text" adds a plain text clip to edit');
  check(
    m.savedTab?.customHere === false && m.savedTab?.empty === true,
    `frames: the Saved half of the Text tab starts empty, with Custom text in Presets (${JSON.stringify(m.savedTab)})`,
  );
  check(
    c?.font === 'Pacifico' && c.italic === true && c.underline === true && c.loaded === true,
    `frames: its font, italic and underline can be changed (${c?.font}, italic ${c?.italic}, underline ${c?.underline})`,
  );
  check(
    c?.has === true && c.groups >= 4,
    `frames: the font list has the popular families, in groups (${c?.fonts} fonts in ${c?.groups} groups)`,
  );
  const tt = m.typedText;
  check(
    tt &&
      tt.wordsTyping === 'Nobody tells you this' &&
      tt.wordsAfter === 'Nobody tells you this' &&
      tt.wordsUndone === tt.wordsBefore &&
      tt.wordsRedone === 'Nobody tells you this' &&
      tt.restored === tt.wordsBefore,
    `frames: words typed in the Text box show at once, stay after leaving the box, and are one step to undo (${JSON.stringify(tt)})`,
  );
  const x = m.export;
  check(
    x && Math.abs((x.durationSec ?? 0) - 6) <= MAX_DURATION_ERROR && x.streams.some((v) => v.startsWith('video')),
    `frames: the short exports (${x?.durationSec?.toFixed(2)} s)`,
  );
}

/** v0.9: the music and sound-effect browser against a stand-in Openverse. */
function checkUi() {
  const u = report.ui;
  if (!u) return check(false, 'ui: not run');
  const t = u.textCards ?? {};
  check(t.cards >= 15 && t.moving >= 5, `ui: the text styles play their animation (${t.moving} of ${t.cards} cards moving between frames)`);
  check(
    t.wide >= 1.8,
    `ui: the text styles are compact font cards, not tall screens (narrowest card is ${Number(t.wide).toFixed(2)}× as wide as tall)`,
  );
  const h = u.headlines ?? {};
  check(h.tiles >= 6 && h.drawn === h.tiles, `ui: the headline cards show their words (${h.drawn} of ${h.tiles} drawn)`);
  check(u.zoneIcons >= 8, `ui: the safe zones are drawn with the app's icons (${u.zoneIcons} icons)`);
  check(u.textCardAdded === 1, `ui: right-click on a text style adds it at the playhead (${u.textCardAdded} text clip added)`);
  const m = u.menus ?? {};
  const has = (list, ...labels) => labels.every((l) => (list ?? []).some((x) => x.includes(l)));
  check(has(m.textCard, 'Add at the playhead'), `ui: text style menu (${(m.textCard ?? []).join(' | ')})`);
  check(
    has(m.media, 'Open in Source', 'Add to the short', 'Make a new short', 'Show in folder', 'Relink', 'Remove from the project'),
    `ui: media menu (${(m.media ?? []).join(' | ')})`,
  );
  check(has(m.short, 'Open in the timeline', 'Rename', 'Duplicate', 'Export', 'Delete'), `ui: short menu (${(m.short ?? []).join(' | ')})`);
  check(
    has(m.preview, 'Play / pause', 'safe zones', 'TikTok', 'Playback resolution'),
    `ui: preview menu (${(m.preview ?? []).join(' | ')})`,
  );
  check(
    has(m.clip, 'Split at the playhead', 'Copy', 'Cut', 'Paste', 'Cross dissolve', 'Delete'),
    `ui: clip menu (${(m.clip ?? []).join(' | ')})`,
  );
  check(has(m.track, 'Lock track', 'track', 'Delete track'), `ui: track menu (${(m.track ?? []).join(' | ')})`);
  check(
    has(m.lane, 'Paste here', 'Add a marker here', 'Add a video track', 'Add an audio track', 'Zoom to fit'),
    `ui: empty timeline menu (${(m.lane ?? []).join(' | ')})`,
  );
  check(
    u.tracks?.added === 1 && u.tracks?.afterDelete === 0,
    `ui: a track added from the menu can be deleted from its label (${JSON.stringify(u.tracks)})`,
  );
  const pb = u.playbar;
  check(
    !!pb &&
      pb.playCentre != null &&
      Math.abs(pb.playCentre - pb.previewCentre) <= 2 &&
      Math.abs(pb.barCentre - pb.previewCentre) <= 2 &&
      pb.barTop >= pb.previewBottom - 1 &&
      (pb.timelineTop == null || pb.barTop < pb.timelineTop),
    `ui: play and pause sit under the preview, centred on it (${JSON.stringify(pb)})`,
  );
  const fr = u.frame;
  check(
    !!fr &&
      fr.before.framed === false &&
      fr.framed.framed === true &&
      fr.framed.id === 'post-x-light' &&
      fr.framed.hasWindow === true &&
      fr.framed.card === 'post-x' &&
      fr.framed.bg === '#ffffff' &&
      fr.framed.shorts === fr.before.shorts &&
      fr.framed.cardLength === fr.framed.clipLength,
    `ui: a template clicked in the gallery frames the short being edited, no new short (${JSON.stringify(fr?.framed)})`,
  );
  check(
    fr?.framed.swapped?.id === 'post-x-dark' && fr.framed.swapped.name === 'Sam Doe',
    `ui: the Dark switch swaps the post on the short for its dark twin and keeps the typed words (${JSON.stringify(fr?.framed.swapped)})`,
  );
  check(fr?.edited.name === 'Sam Doe', `ui: the template's fields change the card on the short (${fr?.edited.name})`);
  check(
    fr?.changed.id === 'post-threads-dark' && fr.changed.card === 'post-threads' && fr.changed.tracks === fr.framed.tracks,
    `ui: choosing another template replaces the first (${JSON.stringify(fr?.changed)})`,
  );
  check(
    fr?.off.framed === false && fr.off.card === null && fr.off.tracks === fr.before.tracks && fr.off.hasWindow === false,
    `ui: None takes the canvas off and puts the short back (${JSON.stringify(fr?.off)})`,
  );
  const se = u.search?.Effects;
  const st = u.search?.Transitions;
  check(
    !!se && se.all >= 35 && se.found.length >= 2 && se.found.length < se.all && se.none === 0 && se.back === se.all,
    `ui: the Effects tab has a search box (${se?.all} effects and presets; "blur" finds ${se?.found.length}; nonsense finds ${se?.none})`,
  );
  check(
    !!st && st.all >= 20 && st.found.length >= 3 && st.found.every((n) => /wipe/i.test(n)) && st.none === 0 && st.back === st.all,
    `ui: the Transitions tab has a search box (${st?.all} transitions; "wipe" finds ${st?.found.join(', ')})`,
  );
  for (const [name, least] of [
    ['Effects', 70],
    ['Transitions', 32],
    ['Effects (sound)', 21],
    ['Transitions (sound)', 6],
  ]) {
    const tl = u.tiles?.[name];
    check(
      !!tl &&
        tl.tiles >= least &&
        tl.blank === 0 &&
        tl.different >= tl.tiles - 1 &&
        (name.includes('(sound)') ? tl.moved === 1 : tl.moved >= 2 && tl.startMs < 1500) &&
        tl.rested,
      `ui: every tile in ${name} shows its own picture, ${name.includes('(sound)') ? 'and stays still under the pointer' : 'plays while hovered and comes to rest again'} (${JSON.stringify(tl)})`,
    );
  }
  const mg = u.merged;
  check(
    !!mg && !mg.tabs.includes('Filters') && mg.tabs.includes('Effects') && mg.jumpBar === false && mg.first === 'filters',
    `ui: filters are the first group of the Effects tab, with no row of group buttons (tabs ${mg?.tabs.join(', ')}; first ${mg?.first})`,
  );
  const lb = u.tools?.library;
  check(
    !!lb &&
      lb.shown.open === 1 &&
      lb.shown.buttonBottom > lb.shown.height - 24 &&
      lb.shown.trackLeft >= lb.shown.buttonRight &&
      lb.collapsed.open === 0 &&
      lb.collapsed.stage > lb.shown.stage + 100 &&
      lb.expanded.stage === lb.shown.stage &&
      lb.again.open === 0 &&
      lb.back.open === 1,
    `ui: the library is as tall as the window, and folds away from the button under the tools or a second click on the open tool (${JSON.stringify(lb)})`,
  );
  const tl = u.tools?.timeline;
  check(
    !!tl && tl.added === 1 && tl.glow.clip >= 1 && tl.glow.row === 1 && tl.after === 0 && tl.kinds.includes('video'),
    `ui: the + beside the timecode adds a row, and an effect held over a clip lights the clip and its row (${JSON.stringify(tl)})`,
  );
  check(
    !!tl && tl.bar.over <= 0 && tl.bar.name >= 40,
    `ui: the whole timeline bar fits, with the short's name still showing (${JSON.stringify(tl?.bar)})`,
  );
  const home = u.home;
  check(
    !!home && home.tiles >= 1 && home.rows === home.tiles,
    `ui: a saved project shows on the home screen with its picture, as a tile or in a list (${JSON.stringify(home)})`,
  );
  const tb = u.tools?.v2?.topbar;
  check(
    !!tb && tb.profilePlain === true && tb.pencil === 0 && tb.tick === true && tb.name === 'Ticked name' && tb.closed === true,
    `ui: Profile is a plain menu button like File; the project name has no pencil and is saved with a tick (${JSON.stringify(tb)})`,
  );
  const pt = u.presetTabs;
  check(
    !!pt &&
      pt.layout?.tabs === 'properties,layout*' &&
      pt.layout.options &&
      !pt.layout.frame &&
      pt.properties?.tabs === 'properties*,layout' &&
      !pt.properties.options &&
      pt.properties.frame &&
      pt.off?.tabs === '' &&
      pt.off.options,
    `ui: a preset on a short moves its options to a Layout tab beside Properties (shown first); the Frame settings stay in Properties; without a preset there is no tab (${JSON.stringify(pt)})`,
  );
  const homeBin = home?.bin;
  check(
    !!homeBin &&
      homeBin.tilesAfterRemove === 0 &&
      homeBin.items === 1 &&
      homeBin.actionsOff === true &&
      homeBin.actionsOn === true &&
      homeBin.asks === true &&
      homeBin.keptAfterAsk === 1 &&
      homeBin.tilesAfterRestore === 1,
    `ui: the home screen has a recycle bin: removing a project puts it there, select all enables Restore and Delete, Delete asks first, and Restore brings the project back (${JSON.stringify(homeBin)})`,
  );
  const mo = u.tools?.motion;
  check(
    !!mo && [mo.closing, mo.opening].every((m) => m.width > 200 && m.at < m.rail && m.at + m.width > m.rail),
    `ui: the library slides out to the left and back in from it (${JSON.stringify(mo)})`,
  );
  const shl = u.tools?.shorts;
  check(
    !!shl &&
      shl.enabled &&
      shl.b.n === shl.a.n + 1 &&
      shl.b.id === shl.a.id &&
      !shl.made.range &&
      shl.made.items > 0 &&
      shl.made.dur <= shl.to - shl.from &&
      shl.made.dur >= shl.to - shl.from - 100000,
    `ui: Create short on the timeline makes a short from the part between the anchors and stays on the short you were on (${JSON.stringify(shl)})`,
  );
  check(
    !!shl && shl.rows.count >= 2 && !shl.rows.clipWords && shl.rows.play === shl.rows.count,
    `ui: the Shorts list shows no clip count and each short has a play button (${JSON.stringify(shl?.rows)})`,
  );
  check(
    !!shl && shl.c.items === shl.b.items + shl.made.items && shl.c.effects === shl.b.effects + shl.made.effects && shl.c.sel > 0,
    `ui: a short dragged onto the timeline brings its clips and their effects, and leaves what was there (${JSON.stringify([shl?.b, shl?.c, shl?.made])})`,
  );
  check(
    !!shl &&
      shl.playing &&
      shl.paused &&
      shl.popup === true &&
      shl.popupClosed === true &&
      shl.d.n === shl.a.n &&
      shl.d.items === shl.a.items,
    `ui: a short's play button plays it in the phone preview window and pauses it, and undo takes the new short and the dropped clips away (${JSON.stringify([shl?.playing, shl?.paused, shl?.a, shl?.d])})`,
  );
  const v2 = u.tools?.v2;
  check(
    !!v2 && v2.frame.sizeBoxes === 2 && v2.frame.topBoxes === 0 && v2.frame.switches === 3 && !v2.frame.labelCut,
    `ui: Frame properties has its own width and height boxes and three guide switches, and the top bar has none (${JSON.stringify(v2?.frame)})`,
  );
  check(
    !!v2 && v2.guideDrawn === true && v2.guideGone === true,
    'ui: a guide switch draws its lines on the preview and switching it off removes them',
  );
  check(
    !!v2 && v2.anchors?.start === 1e6 && v2.anchors?.end === 3e6,
    `ui: In and Out move the yellow anchors to the playhead (${JSON.stringify(v2?.anchors)})`,
  );
  check(
    !!v2 && v2.rowHandles >= 1 && v2.rowHeights?.hi === 180 && v2.rowHeights?.lo === 30,
    `ui: every timeline row has a handle to change its height, kept between the smallest and largest (${JSON.stringify([v2?.rowHandles, v2?.rowHeights])})`,
  );
  check(
    !!v2 &&
      v2.a11y?.cvd === 'mono' &&
      v2.a11y.contrast === 'true' &&
      v2.a11y.motion === 'true' &&
      v2.a11y.ring === 'true' &&
      v2.a11y.filter === 'grayscale(1)' &&
      v2.a11y.zoom === 'function',
    `ui: the accessibility choices reach the page (${JSON.stringify(v2?.a11y)})`,
  );
  check(
    !!v2 &&
      v2.speed?.open === true &&
      v2.speed.closed === true &&
      Math.abs(v2.speed.after?.speed - 2) < 1e-6 &&
      Math.abs(v2.speed.after.length - (v2.speed.before.length * v2.speed.before.speed) / 2) <= 40_000,
    `ui: Ctrl+R opens Speed/Duration and 200% makes the clip half as long (${JSON.stringify(v2?.speed)})`,
  );
  for (const [where, bad] of Object.entries(v2?.narrow ?? {})) {
    if (where === 'width') continue;
    check(
      Array.isArray(bad) && bad.length === 0,
      `responsive: ${where} at its narrowest has nothing sticking out or cut off (${JSON.stringify(bad)})`,
    );
  }
  check(
    !!v2 && v2.language?.tab === true && v2.language.lang === 'es',
    `ui: choosing Español changes the library tabs to Spanish (${JSON.stringify(v2?.language)})`,
  );
  check(
    !!v2 && v2.system?.memory === true && v2.system.cpu === true && v2.system.os === true,
    `ui: Help → System info shows the system, processor and memory (${JSON.stringify(v2?.system)})`,
  );
  check(
    !!v2 && v2.guide?.open && v2.guide.topics >= 12 && v2.guide.cards >= 4 && v2.guide.search === true && v2.guideTopic === true,
    `ui: Help has a product guide with topics, cards and a search box (${JSON.stringify([v2?.guide, v2?.guideTopic])})`,
  );
  check(
    !!v2 &&
      v2.guideSearch?.count >= 2 &&
      v2.guideSearch.speedCard === true &&
      /result/.test(v2.guideSearch.label) &&
      v2.guideNone === 0 &&
      v2.guideDrag >= 2,
    `ui: searching the guide finds cards across topics, a nonsense word finds none, and drag-and-drop cards show a moving picture (${JSON.stringify([v2?.guideSearch, v2?.guideNone, v2?.guideDrag])})`,
  );
  check(
    !!v2 &&
      v2.dropText?.count === v2.dropText?.before + 1 &&
      Math.abs(v2.dropText.x - 0.25) < 0.03 &&
      Math.abs(v2.dropText.y - 0.75) < 0.03,
    `ui: a text tile dragged onto the preview lands where it is let go (${JSON.stringify(v2?.dropText)})`,
  );
  check(
    !!v2 &&
      Array.isArray(v2.emptyScroll) &&
      v2.emptyScroll.length === 2 &&
      v2.emptyScroll.every((e) => e.left > 0 && e.heads >= 1 && e.headsOk && e.lanesOk),
    `ui: scrolling an empty timeline to the right keeps the row labels in place and the row lines running to the edge (${JSON.stringify(v2?.emptyScroll)})`,
  );
  const zm = u.tools?.zoom;
  check(
    !!zm &&
      zm.zoomed > 1.5 &&
      zm.grew > 1.5 &&
      Math.abs(zm.under[0] - 0.25) < 0.02 &&
      Math.abs(zm.under[1] - 0.3) < 0.02 &&
      zm.reset === 1 &&
      !zm.button,
    `ui: the wheel zooms the canvas about the pointer, and Reset fits it again (${JSON.stringify(zm)})`,
  );
  const nm = u.tools?.name;
  check(
    !!nm && nm.selected === 0 && nm.renamed === 'Renamed here' && nm.undone,
    `ui: the name over the canvas opens the canvas settings and renames the short (${JSON.stringify(nm)})`,
  );
  const sh = u.tools?.shape;
  const half = (v) => (sh ? v / 2 / sh.resized.canvas : 0);
  check(
    !!sh &&
      sh.drawn?.kind === 'shape' &&
      sh.drawn.shape === 'ellipse' &&
      Math.abs(sh.drawn.x - 0.4) < 0.02 &&
      Math.abs(sh.drawn.y - 0.4) < 0.02 &&
      Math.abs(sh.drawn.w - 432) < 12 &&
      sh.resized.w > sh.drawn.w + 150 &&
      sh.resized.h === sh.drawn.h &&
      Math.abs(sh.handleMoved - sh.pointerMoved) <= 4,
    `ui: the shape tool draws a shape where it is dragged, and its side handles resize it (${JSON.stringify(sh && { drawn: sh.drawn, resized: sh.resized, handleMoved: sh.handleMoved, pointerMoved: sh.pointerMoved })})`,
  );
  check(
    !!sh &&
      Math.abs(sh.left.x - half((sh.resized.w * sh.resized.canvas) / 1080)) < 0.005 &&
      Math.abs(sh.right.x - (1 - half((sh.resized.w * sh.resized.canvas) / 1080))) < 0.005 &&
      Math.abs(sh.centre.x - 0.5) < 0.002 &&
      sh.top.y < 0.4 &&
      sh.sections.includes('card') &&
      !sh.sections.includes('placement'),
    `ui: the align buttons put a clip against the canvas's sides and in its middle (${JSON.stringify(sh && { left: sh.left, right: sh.right, centre: sh.centre, top: sh.top, sections: sh.sections })})`,
  );
  check(
    !!mg?.clicked && JSON.stringify(mg.clicked.has) === JSON.stringify(mg.clicked.had) && mg.clicked.hints === 1 && mg.clicked.none === 0,
    `ui: a click on an effect or filter tile changes nothing and says to drag it, and there is no "None" tile (${JSON.stringify(mg?.clicked)})`,
  );
  check(
    JSON.stringify(u.filterDrags) === '[["noir"],["sunset"]]',
    `ui: a filter dragged onto a clip takes the place of the one it had (${JSON.stringify(u.filterDrags)})`,
  );
  check(u.studio?.together === 2, `ui: an effect dropped on one of two picked clips goes on both (${u.studio?.together})`);
  const td = u.transitionDrag;
  check(
    !!td &&
      JSON.stringify(td.clicked) === JSON.stringify(td.none) &&
      td.dragged.length === td.none.length + 1 &&
      td.dragged.includes('wipe'),
    `ui: a click on a transition adds nothing; dragged onto a clip it is added (${JSON.stringify(td)})`,
  );
  const lib = u.library;
  check(
    !!lib &&
      lib.shelves.All === lib.all &&
      lib.shelves.Videos >= 1 &&
      lib.shelves.Videos <= lib.shelves.All &&
      lib.shelves.Audio <= lib.shelves.All - lib.shelves.Videos,
    `ui: My library has All, Videos and Audio (${JSON.stringify(lib?.shelves)} of ${lib?.all})`,
  );
  check(
    !!lib && lib.popup.upload && lib.popup.link && lib.closed,
    `ui: the plus opens a popup with an upload box and a link (${JSON.stringify(lib?.popup)})`,
  );
  const sx = u.studio;
  check(
    sx?.bare === 0 &&
      JSON.stringify(sx.added) === '["colour-correction","colour-wheels","colour-curves","colour-hsl","colour-lut"]' &&
      JSON.stringify(sx.panels) === JSON.stringify(sx.added),
    `ui: colour controls show only for the colour effects on the clip, always in the same order (${JSON.stringify(sx?.added)})`,
  );
  check(/ready/.test(sx?.cleanup ?? ''), `ui: a clean-up effect makes its copy and says so (${sx?.cleanup})`);
  const bright = (m) => (m ? m[0] + m[1] + m[2] : 0);
  const s = sx?.sliders;
  check(
    !!s &&
      bright(s.brighter) > bright(s.plain) * 1.05 &&
      bright(s.darker) < bright(s.plain) * 0.6 &&
      Math.abs(s.grey[0] - s.grey[2]) < 2.5 &&
      Math.abs(bright(s.reset) - bright(s.plain)) < 1,
    `ui: the Colour correction sliders change the exported picture and Reset undoes them (${JSON.stringify(s)})`,
  );
  check(
    !!sx?.curve?.stored && bright(sx.curve.mean) < bright(s?.plain) - 3,
    `ui: dragging the tone curve down darkens the picture (${JSON.stringify(sx?.curve)})`,
  );
  check(
    sx?.wheel?.x > 0.3 && sx.wheel.mean[0] - s.plain[0] > sx.wheel.mean[2] - s.plain[2] + 3,
    `ui: the shadows wheel pulls toward the colour dragged to (${JSON.stringify(sx?.wheel)})`,
  );
  check(sx?.hsl === -1, `ui: an HSL band's sliders belong to that band (${sx?.hsl})`);
  check(
    sx?.lut?.name === 'Inverted' && Math.abs(sx.lut.mean[0] - (255 - s.plain[0])) < 40,
    `ui: an imported .cube file is applied and kept in the project (${JSON.stringify(sx?.lut)})`,
  );
  const cp = sx?.compare;
  check(
    !!cp && cp.held > cp.graded + 20 && Math.abs(cp.released - cp.graded) < 3,
    `ui: holding the eye shows the original in the preview, and letting go brings the grade back (${JSON.stringify(cp)})`,
  );
  check(
    !!sx?.auto && typeof sx.auto.exposure === 'number' && typeof sx.auto.temperature === 'number',
    `ui: Auto reads the frame and sets light and white balance (${JSON.stringify(sx?.auto && { e: sx.auto.exposure, c: sx.auto.contrast, t: sx.auto.temperature, n: sx.auto.tint })})`,
  );
  const bl = sx?.blend;
  const close = (got, want) => !!got && got.every((v, i) => Math.abs(v - want(bl.normal[i])) < 3);
  check(
    !!bl &&
      bl.effects.includes('blend') &&
      !sx.blendOff.includes('blend') &&
      close(bl.multiply, (v) => v * 0.502) &&
      close(bl.screen, (v) => 128 + v * 0.498),
    `ui: blend modes mix the clip with what is under it, and Normal removes the mode (${JSON.stringify(bl)})`,
  );
  check(
    !!sx?.ramp && sx.ramp.after === sx.ramp.before + 9 && new Set(sx.ramp.speeds).size >= 4,
    `ui: a speed ramp cuts the clip into pieces with their own speeds (${JSON.stringify(sx?.ramp)})`,
  );
  check(
    (sx?.pasted ?? []).includes('colour-correction') && sx.pasted.includes('sepia'),
    `ui: effects and colour copy from one clip to another (${JSON.stringify(sx?.pasted)})`,
  );
  check(sx?.everyClip === true, 'ui: "use this colour on every clip" reaches every video clip');
  check(
    JSON.stringify(u.filterDrop) === '["vivid"]',
    `ui: a filter dragged onto a clip on the timeline is put on it (${JSON.stringify(u.filterDrop)})`,
  );
  check(
    JSON.stringify(u.soundClicks) === '[["echo"],["echo","bass"],["echo","lofi"],["echo","phone"]]' ||
      JSON.stringify(u.soundClicks) === '[["echo"],["echo","bass"],["echo","lofi"],["echo","telephone"]]',
    `ui: a sound effect and a sound filter go on the clip's sound, one filter at a time, dragged onto the clip (${JSON.stringify(u.soundClicks)})`,
  );
  const sc = Object.entries(u.soundChanges ?? {});
  check(
    sc.length >= 26 && sc.every(([, v]) => v >= 0.01),
    `ui: every sound effect, filter and transition changes the export mix (${sc.map(([k, v]) => `${k} ${v}`).join(', ')})`,
  );
  check(
    /Echo/.test(u.soundStack ?? '') && /Sound filter/i.test(u.soundStack ?? ''),
    `ui: Properties lists a clip's sound effects and filter under Sound effects (${u.soundStack})`,
  );
  const loud = Object.entries(u.soundLoudness ?? {});
  check(
    // The limiter is there to make things louder; it must still not clip.
    loud.length >= 20 && loud.every(([k, [level, peak]]) => level >= 0.4 && (level <= 1.5 || k === 'limiter') && peak <= 1),
    `ui: no sound effect or filter makes a voice much louder or quieter, or clips it (${loud.map(([k, [l, p]]) => `${k} ${l}/${p}`).join(', ')})`,
  );
  const an = u.anchors;
  check(
    !!an && an.flag.w >= 24 && an.flag.h >= 20 && an.p1 > an.p0 + 400_000,
    `ui: the playhead flag is a big grab area and dragging it moves the playhead (${an?.flag.w}x${an?.flag.h}px, ${an?.p0} to ${an?.p1})`,
  );
  check(
    !!an &&
      /[0-9]/.test(an.label.start) &&
      /[0-9]/.test(an.label.end) &&
      an.length1 === an.length0 &&
      an.length2 === an.length0 &&
      an.first === 0 &&
      an.range1.start === 0 &&
      an.range1.end < an.length0 &&
      an.range2.start > 0 &&
      an.range2.end === an.range1.end &&
      an.range3.start === 0 &&
      an.range3.end === an.range1.end &&
      an.cropped === an.range2.end - an.range2.start,
    `ui: the start and end anchors show their time and set the part that plays; nothing is deleted and undo works (${JSON.stringify(an && { label: an.label, length: [an.length0, an.length1, an.length2, an.length3], range: [an.range1, an.range2, an.range3], cropped: an.cropped })})`,
  );
  check(
    !!an && an.greyEnd > 20 && an.greyStart > 5 && an.bar === true,
    `ui: the parts outside the anchors are greyed out (${an?.greyStart}px at the start, ${an?.greyEnd}px at the end) and the timeline has a scroll bar (${an?.bar})`,
  );
  const fm = u.formats;
  check(
    !!fm &&
      fm.landscape?.ok &&
      fm.landscape.inside &&
      fm.landscape.framed &&
      fm.square?.ok &&
      fm.square.inside &&
      fm.portrait?.ok &&
      fm.portrait.inside &&
      fm.landscape.cardScale < fm.portrait.cardScale &&
      fm.square.cardScale <= fm.portrait.cardScale + 1e-9,
    `ui: the canvas fits portrait, landscape and square frames (card scale ${fm?.landscape?.cardScale?.toFixed?.(2)} / ${fm?.square?.cardScale?.toFixed?.(2)} / ${fm?.portrait?.cardScale?.toFixed?.(2)})`,
  );
  check(
    !!fm?.none && /None/.test(fm.none.title ?? '') && fm.none.fit === 'blur-fill',
    `ui: "None" has a fill choice that sets the clips (${JSON.stringify(fm?.none)})`,
  );
  const ph = u.phones ?? {};
  check(
    Object.keys(ph).length >= 6 && 'iphone-18-pro-max' in ph && Object.values(ph).every((v) => v === true),
    `ui: the phone preview draws the picture on every phone model (${Object.keys(ph).length}: ${JSON.stringify(ph)})`,
  );
  const pf = u.phoneFit ?? {};
  check(
    pf.topBar < 30 && pf.bottomBar < 30 && pf.left > 60 && pf.right > 60 && pf.middle > 60,
    `ui: the whole frame shows on a tall phone: black bars above and below, the picture across the full width (${JSON.stringify(pf)})`,
  );
  const pp = u.phonePlay ?? {};
  check(u.phoneSafeZones === true, 'ui: the safe zones can be laid over the picture in the phone window');
  check(
    typeof pp.regionBtn === 'string' &&
      pp.regionBtn.includes('selected region') &&
      pp.regionEnd?.playing === false &&
      Math.abs(pp.regionEnd.time - pp.anchors.end) < 80_000 &&
      pp.wholeEnd?.time > pp.anchors.end + 0.3 * (pp.dur - pp.anchors.end),
    `ui: Play in the phone window runs the selected region, and the whole short when asked (${JSON.stringify(pp)})`,
  );
  const bn = u.bigNumber ?? {};
  check(
    bn.typedWhole?.kind === 'bignumber' && bn.typedWhole.value === 9250 && bn.typedDecimal?.value === 36.5,
    `ui: the number typed in a Big number is the one it counts up to (${JSON.stringify(bn)})`,
  );
  const bs = fm?.blurSliders;
  check(
    bs?.sliders === 2 && bs.blur > 0.95 && bs.zoom > 2.9,
    `ui: the Gaussian blur fill has Blur and Zoom sliders that change the clip (${JSON.stringify(bs)})`,
  );
  const ly = u.layouts;
  check(
    !!ly &&
      ly.presetOn?.framed === true &&
      ly.presetOn.tiles === 9 &&
      ly.presetOn.custom === true &&
      ly.presetOn.pressed.length === 0 &&
      ly.presetOn.zones === true,
    `ui: the Layouts half has Normal, 2 stacked, face cam + screen, 2 side by side, 3 stacked, 1 big + 2, 4 grid, Picture in picture and Custom, none is on while a preset is, and a portrait canvas shows the safe zones (${ly?.presetOn?.tiles} tiles)`,
  );
  check(
    !!ly &&
      ly.stack?.framed === false &&
      ly.stack.mode === 'stack' &&
      ly.stack.count === 2 &&
      ly.stack.pressed.join() === 'stack' &&
      ly.stack3?.mode === 'stack3' &&
      ly.stack3.count === 3 &&
      ly.pip?.mode === 'pip',
    `ui: choosing a layout takes the preset off and puts the layout on the video (${ly?.stack?.mode}, ${ly?.stack3?.mode}, ${ly?.pip?.mode})`,
  );
  check(
    !!ly &&
      ly['new-facecam']?.mode === 'stack' &&
      ly['new-facecam'].count === 2 &&
      ly['new-facecam'].pressed.join() === 'facecam' &&
      ly['new-grid3']?.count === 3 &&
      ly['new-grid4']?.count === 4 &&
      ly['new-grid4'].inside &&
      ly['new-stack']?.pressed.join() === 'stack',
    `ui: face cam + screen, 1 big + 2 and 4 grid each put their windows on the video (${['new-facecam', 'new-grid3', 'new-grid4', 'new-stack'].map((k) => ly?.[k]?.pressed?.join()).join(' / ')})`,
  );
  check(
    !!ly &&
      ['square', 'landscape', 'portrait'].every(
        (n) => ly[`pip-${n}`]?.inside && ly[`stack3-${n}`]?.inside && ly[`stack3-${n}`].count === 3,
      ) &&
      ly['pip-square'].pipSquare === true &&
      ly['pip-square'].w === 1080 &&
      ly['pip-square'].h === 1080 &&
      ly['pip-landscape'].w === 1920,
    'ui: switching to 1:1, landscape and portrait draws the windows again: all stay inside the frame and a square window stays square',
  );
  check(
    !!ly &&
      ly['pip-portrait']?.area === null &&
      ly['pip-landscape']?.area?.height === 1 &&
      Math.abs(ly['pip-landscape'].area.width * 1920 - 607.5) < 1 &&
      Math.abs(ly['pip-square']?.area?.width * 1080 - 607.5) < 1 &&
      Math.abs(ly['stack3-landscape']?.area?.width * 1920 - 607.5) < 1 &&
      ly['stack3-portrait']?.area === null &&
      Math.abs(ly['pip-landscape'].mainSrc.w - ly['pip-portrait'].mainSrc.w) < 1e-6,
    'ui: changing the format keeps the layout in proportion (nothing squashed), fills the rest with the background, and the way back gives the layout back exactly',
  );
  check(
    !!ly &&
      ly['pip-square']?.zones === false &&
      ly['pip-landscape']?.zones === false &&
      ly['pip-portrait']?.zones === true &&
      ly.stack?.editingSource === true,
    'ui: no social-app safe zones on a square or landscape canvas, and a layout opens the screen to draw the speakers',
  );
  check(
    !!ly &&
      ly.emptyPreset?.framed === true &&
      ly.emptyPreset.dialog === false &&
      ly.emptyPreset.videos === 0 &&
      ly.emptyThenVideo?.dialog === false &&
      ly.emptyThenVideo.videos === 1 &&
      ly.emptyThenVideo.framed === true &&
      ly.emptyThenVideo.windows === 1,
    `ui: a preset on a short with no video opens no dialog and leaves the space blank, and the video added later is framed (${JSON.stringify(ly?.emptyPreset)} then ${JSON.stringify(ly?.emptyThenVideo)})`,
  );
  check(
    !!ly &&
      ly.presetAgain?.framed === true &&
      ly.presetAgain.pressed.length === 0 &&
      ly.normal?.framed === false &&
      ly.normal.mode === null,
    'ui: choosing a preset takes the layout off, and Normal takes both off (only one is on at a time)',
  );
  check(
    u.cardThumbs >= 10 && u.cardsAfterStyles === true,
    `ui: the Graphics tab shows the social, review and data graphics first and the cards and stories under them (${u.cardThumbs} cards, ${u.cardButtons} buttons)`,
  );
  const gt = u.graphicTiles ?? {};
  check(
    gt.tiles >= 12 &&
      gt.drawn === gt.tiles &&
      ['follow', 'subscribe', 'review', 'bignumber', 'percent', 'bars', 'gauge'].every((x) => (gt.kinds ?? []).includes(x)),
    `ui: every graphic tile is drawn (${gt.drawn} of ${gt.tiles}; kinds: ${(gt.kinds ?? []).join(', ')})`,
  );
  check(
    u.textTabCards === 2,
    `ui: the Text tab ends with the cards made of words (${u.textTabCards} drawn cards, besides the plain-text ones)`,
  );
  const lo = u.lookOptions;
  check(
    lo?.font === 'Oswald' && lo.size === 120 && Math.abs(lo.radius - 40 * lo.scale) < 0.01,
    `ui: a look takes its font, text size and the corner radius of the video (${JSON.stringify(lo)})`,
  );
  const posts = Object.entries(u.posts ?? {});
  check(
    posts.length === 17 &&
      posts.every(([id, p]) =>
        id.startsWith('post-')
          ? p.kind === id.replace(/-(light|dark)$/, '') && p.theme === id.split('-').pop() && p.hasWindow
          : String(p.kind).startsWith('post-') && p.hasWindow,
      ),
    `ui: the post templates (X, Instagram, Threads, LinkedIn in light and dark, plus the nine frame looks) put your video in a window on the card (${posts.length} made)`,
  );
}

function checkMusic() {
  const m = report.music;
  if (!m) return check(false, 'music: not run');
  const asked = musicServer.requests;
  const searches = asked.filter((r) => r.path === '/v1/audio/');
  const param = (r, k) => new URLSearchParams(r.query).get(k);
  check(
    m.rows === 11 && m.badges.every((b) => /^(CC0( 1\.0)?|CC BY( 4\.0)?|CC BY-SA( 4\.0)?|Public Domain)$/.test(b)),
    `music: a search lists only tracks that can be used (${m.rows} tracks: ${[...new Set(m.badges)].join(', ')})`,
  );
  check(m.sources?.includes('audius') && m.sources.includes('jamendo'), `music: one search shows both sources (${m.sources?.join(', ')})`);
  check(m.filters === 0, `music: there is a search box and no filters (${m.filters} filter controls)`);
  const musicReqs = searches.filter((r) => param(r, 'q') === 'upbeat piano' && param(r, 'category') === 'music');
  const musicReq = musicReqs[0] ?? { query: '' };
  check(
    param(musicReq, 'license_type') === 'commercial,modification' && param(musicReq, 'mature') === 'false',
    `music: the request asks for music, commercial + modification, nothing mature (${musicReq.query})`,
  );
  check(musicReqs.length === 1, `music: the same search a second time is answered from the saved results (${musicReqs.length} request)`);
  const songReq = asked.find((r) => r.path === '/audius/v1/tracks/search' && param(r, 'query') === 'upbeat piano');
  check(
    param(songReq ?? { query: '' }, 'app_name') === 'TheClipper',
    `music: songs are searched with the app name and no key (${songReq?.query})`,
  );
  const sfxReq = searches.find((r) => param(r, 'q') === 'whoosh' && param(r, 'source') === 'freesound');
  check(
    !!sfxReq && JSON.stringify(m.sfxSources) === '["freesound"]',
    `music: sound effects ask the Freesound source only (${m.sfxSources?.join(', ')})`,
  );
  check(m.songPlayed === true, 'music: a song plays in the list');
  check(
    m.cardButtons === 2 && m.cardDraggable === true && m.dropped === 1,
    `music: a card is just the song and who made it, with a small play button and a + (${m.cardButtons} buttons); dragging it onto the timeline adds it there (dropped ${m.dropped})`,
  );
  check(m.outlineBars >= 50 && m.previewProgress >= 0, `music: preview plays and its outline arrives (${m.outlineBars} bars)`);
  check(m.previewStoppedByPlay === true, 'music: starting the timeline stops the preview');
  const it = m.music?.items?.[0];
  check(
    m.music?.before === 0 && m.music.items.length === 1 && it && Math.abs(it.start - 2e6) < 1000 && it.end <= m.shortLen + 1000,
    `music: Add to timeline puts the track at the playhead and ends it by the end of the short (${it?.start} to ${it?.end} of ${m.shortLen})`,
  );
  check(
    it && it.volumeDb === -14 && it.fadeOut > 0 && it.fadeOut <= 1_000_000,
    `music: the track sits under the voice at ${it?.volumeDb} dB with a fade-out of ${it?.fadeOut} µs`,
  );
  check(
    /^Music: "Hit \d+ \(search upbeat piano\)" by Artist \d+ \(CC BY\) https:\/\/audius\.co\//.test(m.creditsText) &&
      m.creditsFooter.startsWith('1 credited'),
    `music: the credit line is made for the video description (${JSON.stringify(m.creditsText)})`,
  );
  check(m.copyEnabled === true, 'music: "Copy credits" is available once a track is used');
  check(
    m.afterUndo === 0 && m.afterRedo === 1,
    `music: one undo removes the track and its credit; redo brings both back (${m.afterUndo}, ${m.afterRedo})`,
  );
  check(
    Array.isArray(m.soundAfterSource) && m.soundAfterSource.length === 0,
    `music: the sound still plays on returning to a short after another was shown for a while (${JSON.stringify(m.soundAfterSource)})`,
  );
  check(
    m.templateAdd?.found === true && m.templateAdd.visible === true && m.templateAdd.tab === 'Music',
    `music: on a short made from a template the added track is scrolled into view and the Music tab stays open (${JSON.stringify(m.templateAdd)})`,
  );
  const both = m.bothCredits?.split('\n') ?? [];
  check(
    both.length === 2 && both.some((l) => l.startsWith('Sound effect: ')) && both.some((l) => l.startsWith('Music: ')),
    `music: a sound effect is credited too, one line each (${both.length} lines)`,
  );
  const sfx = m.both?.find((x) => x.title.startsWith('Effect'));
  check(
    sfx && Math.abs(sfx.start - 0.5e6) < 1000 && !sfx.volumeDb,
    `music: the sound effect plays at the playhead at full level (${sfx?.start}, ${sfx?.volumeDb ?? 0} dB)`,
  );
  check(m.fileKept === true, `music: the downloaded track is kept in the app's folder (${m.filePath})`);
  const downloads = asked.filter((r) => r.path.startsWith('/files/') || r.path.startsWith('/audiofile/'));
  const per = new Map();
  for (const d of downloads) per.set(d.path, (per.get(d.path) ?? 0) + 1);
  check(
    downloads.length >= 3 && [...per.values()].every((n) => n === 1),
    `music: each file is downloaded once (${[...per.values()].join(', ')})`,
  );
  check(/break|minute/i.test(m.rateLimit ?? ''), `music: a rate-limited source gives a plain message ("${m.rateLimit}")`);
  check(searches.filter((r) => param(r, 'q') === 'ratelimit').length <= 1, 'music: a rate-limited search is not repeated at once');
  const x = m.export;
  check(
    !!x && x.streams.some((s) => s.startsWith('audio')) && Math.abs((x.durationSec ?? 0) - (m.shortLen ?? 0) / 1e6) <= MAX_DURATION_ERROR,
    `music: the short exports with its sound (${x?.durationSec?.toFixed(2)} s)`,
  );
}

/** v0.6: template gallery, profile, three shorts by swapping media, replace media, .clipprofile, shortcuts. */
function checkTemplates() {
  const t = report.templates;
  if (!t) return check(false, 'templates: not run');
  const gallery = t.gallery;
  check(
    gallery?.cards === 12 && gallery.blank.length === 0,
    `templates: ${gallery?.cards} templates in the gallery, every thumbnail drawn${gallery?.blank?.length ? `; blank: ${gallery.blank.join(', ')}` : ''}`,
  );
  const lh = t.libraryHalves ?? {};
  check(
    lh.layoutsOpen === true && (lh.first ?? []).join() === 'Layouts,Presets',
    `templates: the Layouts tab opens on the window layouts, listed before the presets (${JSON.stringify(lh)})`,
  );
  const lp = t.layoutPhotos ?? {};
  check(
    lp.tiles === 9 && lp.windows === 21 && lp.loaded === 21 && lp.different === 21,
    `templates: every layout tile shows its own photos (${JSON.stringify(lp)})`,
  );
  const gl = t.galleryLight;
  check(
    gl?.cards === 12 && gl.light === 12 && gl.bright >= 6,
    `templates: every tile shows the light version of its look, all twelve, drawn bright (${JSON.stringify(gl)})`,
  );
  check(
    t.gallerySearch === 0 && t.galleryButtons === 0 && t.noneFirst === true,
    `templates: the canvas gallery has no search box and no buttons on the tiles, and "None" comes first (${t.gallerySearch} search boxes, ${t.galleryButtons} buttons)`,
  );
  check(t.favourites?.includes('dev-terminal-light'), `templates: a starred template is remembered (${t.favourites?.join(', ')})`);
  check(t.fillTitleDefault === 'Made with The Clipper', `profile: the fill form starts with the profile's text ("${t.fillTitleDefault}")`);
  const shorts = t.shorts ?? [];
  check(
    shorts.length === 3 &&
      shorts.every((s) => s.template === 'blur-fill' && s.profile && s.logo === 1 && s.music >= 1 && s.title === 'Made with The Clipper') &&
      new Set(shorts.map((s) => s.media.join())).size === 3,
    `profile: three shorts from three videos (${shorts.map((s) => s.media.join()).join(', ')}), each with the logo and music`,
  );
  check(t.sameShape, 'profile: the three shorts differ only in their media (same tracks, clips, text, logo, effects)');
  check(
    t.logoPixels?.count > 200 && t.logoPixels.box?.[0] > 0.6 && t.logoPixels.box?.[3] < 0.3,
    `profile: the logo is drawn in the top-right corner (${t.logoPixels?.count} pixels, box ${t.logoPixels?.box?.map((v) => v.toFixed(2)).join(', ')})`,
  );
  const e = t.export;
  check(
    !!e && e.streams.some((x) => x.startsWith('video')) && e.streams.some((x) => x.startsWith('audio')) && e.durationSec > 0.5,
    `profile: export has video and audio (${e?.streams?.join(', ')}; ${e?.durationSec?.toFixed(2)} s)`,
  );
  const rt = t.roundTrip;
  check(
    rt?.sameProfile && rt.newId && rt.sameLogo && rt.sameMusic,
    `profile file: ${t.exportedTo} imports back identical, with the same logo and music (${JSON.stringify(rt)})`,
  );
  check(
    t.shortcut?.afterOld === 'select' && t.shortcut.afterNew === 'razor',
    `shortcuts: Razor moved to X; C does nothing now, X picks the razor (${JSON.stringify(t.shortcut)})`,
  );
}

check(report.ok, `capture run finished${report.error ? `: ${report.error}` : ''}`);

if (link) {
  const l = report.link;
  if (l) {
    const sectionLen = l.section ? l.section.end - l.section.start : null;
    check(
      l.site === 'youtube' || l.site === 'twitch' || l.site === 'kick',
      `link import: "${l.name}" from ${l.site}, looked up in ${(l.lookupMs / 1000).toFixed(1)} s`,
    );
    check(
      sectionLen === 20 && l.downloadLabel.includes('0:20'),
      `link import: section ${JSON.stringify(l.section)} (button "${l.downloadLabel}")`,
    );
    check(
      Math.abs(l.durationSec - 20) <= 3,
      `link import: downloaded ${l.durationSec.toFixed(2)} s in ${(l.downloadMs / 1000).toFixed(1)} s (want 20 ± 3)`,
    );
    check(l.height > 0 && l.height <= 720, `link import: ${l.width}×${l.height} (720p or less)`);
    check(l.leftInList === 0, `link import: finished download left the downloads list (${l.leftInList} left)`);
    lines.push(`INFO  link import: ${l.chapters} chapter(s), ${l.heatmap} heatmap point(s) kept; saved to ${l.path}`);
    const batch = l.batch ?? [];
    check(
      l.fromLink >= 2 &&
        batch.length >= 2 &&
        batch.every((f) => f.streams.some((x) => x.startsWith('video')) && f.streams.some((x) => x.startsWith('audio'))),
      `link import: ${l.fromLink} shorts cut from the section and batch-exported (${batch.map((f) => `${f.short} ${f.durationSec?.toFixed(2)} s`).join(', ')})`,
    );
  } else check(false, 'link import: not run');
}
if (uiOnly) {
  checkUi();
  console.log(`\n${lines.join('\n')}\n\nScreenshots and report: ${outDir}`);
  process.exit(failures.length ? 1 : 0);
}
if (importOnly) {
  checkImport();
  console.log(`\n${lines.join('\n')}\n\nScreenshots and report: ${outDir}`);
  process.exit(failures.length ? 1 : 0);
}
if (framesOnly) {
  checkFrames();
  console.log(`\n${lines.join('\n')}\n\nScreenshots and report: ${outDir}`);
  process.exit(failures.length ? 1 : 0);
}
if (musicOnly) {
  checkMusic();
  console.log(`\n${lines.join('\n')}\n\nScreenshots and report: ${outDir}`);
  process.exit(failures.length ? 1 : 0);
}
if (masksOnly) {
  checkMasks();
  console.log(`\n${lines.join('\n')}\n\nScreenshots and report: ${outDir}`);
  process.exit(failures.length ? 1 : 0);
}
if (templatesOnly) {
  checkTemplates();
  console.log(`\n${lines.join('\n')}\n\nScreenshots and report: ${outDir}`);
  process.exit(failures.length ? 1 : 0);
}
if (linkOnly) {
  console.log(`\n${lines.join('\n')}\n\nScreenshots and report: ${outDir}`);
  process.exit(failures.length ? 1 : 0);
}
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

// Batch export through the dialog: every short, H.264 + AAC each.
if (report.batch) {
  const b = report.batch;
  const ok = b.files.every((f) => f.streams.some((s) => s.startsWith('video:h264')) && f.streams.some((s) => s.startsWith('audio:aac')));
  check(
    b.count >= 2 && b.files.length === b.count && ok,
    `batch export: ${b.count} shorts in one go (${b.files.map((f) => f.file.split(/[\\/]/).pop()).join(', ')})`,
  );
} else check(false, 'batch export: not run');

// Every format from the 6-second first short.
const FORMAT_WANT = {
  'mp4-h265': { video: 'hevc', audio: 'aac' },
  'mov-h264': { video: 'h264', audio: 'aac' },
  'webm-vp9': { video: 'vp9', audio: 'opus' },
  'webm-av1': { video: 'av1', audio: 'opus', width: 720 },
  gif: { video: 'gif', audio: null },
  mp3: { video: null, audio: 'mp3' },
  wav: { video: null, audio: 'pcm_s16le' },
  m4a: { video: null, audio: 'aac' },
  'mp4-h264': { video: 'h264', audio: 'aac', maxBytes: 1024 * 1024 },
};
if (report.formats) {
  for (const r of report.formats.results) {
    const want = FORMAT_WANT[r.format];
    const video = r.streams.find((s) => s.startsWith('video:'));
    const audio = r.streams.find((s) => s.startsWith('audio:'));
    const codecOk =
      (want.video ? video?.startsWith(`video:${want.video}`) : !video) && (want.audio ? audio?.startsWith(`audio:${want.audio}`) : !audio);
    const widthOk = !want.width || video?.includes(` ${want.width}x`);
    const durOk = Math.abs((r.durationSec ?? 0) - 6) <= 0.15;
    const sizeOk = !want.maxBytes || r.sizeBytes <= want.maxBytes;
    const coverOk = r.format !== 'mp4-h265' || (r.cover && r.cover.width === 1080 && r.cover.height === 1920);
    const mb = (r.sizeBytes / 1024 / 1024).toFixed(2);
    check(
      codecOk && widthOk && durOk && sizeOk && coverOk,
      `format ${r.format}${want.maxBytes ? ' (under 1 MB)' : ''}: ${r.streams.join(', ')} · ${r.durationSec?.toFixed(2)} s · ${mb} MB · ${r.encoder} · ${(r.elapsedMs / 1000).toFixed(1)} s${r.cover ? ` · cover ${r.cover.width}x${r.cover.height}` : ''}${r.note ? ` · ${r.note}` : ''}`,
    );
  }
  check(
    report.formats.results.length === Object.keys(FORMAT_WANT).length,
    `formats: ${report.formats.results.length} exported in ${(report.formats.totalMs / 1000).toFixed(1)} s`,
  );
} else check(false, 'formats: not run');

if (content) {
  const c = report.content;
  if (c) {
    const maxDiff = (a, b) => (a && b ? Math.max(...a.map((v, i) => Math.abs(v - b[i]))) : Infinity);
    check(
      c.packs.some((p) => p.startsWith('essentials@') && p.endsWith(':built-in')) && c.problems.length === 0,
      `content: built-in packs ${c.packs.join(', ')}${c.problems.length ? `; problems: ${c.problems.join('; ')}` : ''}`,
    );
    check(
      ['golden-hour', 'moody-blue', 'matte-film'].every((l) => c.looks.includes(l) && c.filterOptions.includes(l)) &&
        c.starters.length >= 6 &&
        c.textPresets.includes('hook-neon') &&
        ['all-vertical', 'tiktok', 'reels', 'shorts'].every((z) => c.zones.includes(z)),
      `content: ${c.looks.length} looks in the Filter effect, ${c.starters.length} starter presets, ${c.textPresets.length} text presets, zones ${c.zones.join(', ')}`,
    );
    check(
      c.oldChoice?.mock === true && c.oldChoice.boxes === 0 && !c.oldChoice.options.includes('all-vertical'),
      `content: there are no plain shaded safe-zone boxes: the old "All platforms" choice shows an app's screen and is not offered (${JSON.stringify(c.oldChoice)})`,
    );
    check(c.zoneShown === 'tiktok', `content: preview shows the ${c.zoneShown} safe zones`);
    check(
      ['tiktok', 'reels', 'shorts'].every((z) => c.safeMock?.[z]?.mock && c.safeMock[z].icons >= 8 && c.safeMock[z].words.length > 20),
      `content: each platform's safe zones are drawn as its screen with icons and sample text (${['tiktok', 'reels', 'shorts'].map((z) => z + ' ' + c.safeMock?.[z]?.icons + ' icons').join(', ')})`,
    );
    check(
      maxDiff(c.still, c.plain) >= 6 && maxDiff(c.cover, c.still) <= 4,
      `content: Golden hour look changes the frame by ${maxDiff(c.still, c.plain).toFixed(1)}/255; export window matches the preview within ${maxDiff(c.cover, c.still).toFixed(1)}/255 (preview ${c.still}, export cover ${c.cover})`,
    );
    const d = c.download;
    check(
      !!d && d.packs.includes('e2e-pack@2:downloaded') && d.look && d.text && d.filter,
      `content: test pack downloaded and in use (${d ? d.packs.join(', ') : 'no result'})`,
    );
    check(
      !!d &&
        d.state === 'error' &&
        /e2e-bad/.test(d.message ?? '') &&
        /e2e-offsite/.test(d.message ?? '') &&
        !d.packs.some((p) => /bad|offsite/.test(p)),
      `content: tampered and off-site packs refused ("${d?.message}")`,
    );
    check(
      content.requests.length > 0 &&
        content.requests.every((r) => /^TheClipper\/\d/.test(r.ua)) &&
        !content.requests.some((r) => r.url.includes('localhost')),
      `content: ${content.requests.length} request(s) to the test server, User-Agent "${content.requests[0]?.ua}"`,
    );
  } else check(false, 'content: not run');
}

if (!goldenOnly && !linkOnly) {
  const l = report.layout;
  if (l) {
    // Red = left speaker, blue = right speaker of the fixture. Is a colour mostly that channel?
    const red = (p) => !!p && p[0] > 150 && p[2] < 110;
    const blue = (p) => !!p && p[2] > 150 && p[0] < 110;
    check(
      l.mode === 'stack' && l.regions === 2 && l.editingSource && l.sourceRects === 2,
      `layout: 2 stacked picked in Properties (${l.mode}, ${l.regions} windows); the preview switched to the source frame with ${l.sourceRects} rectangles`,
    );
    check(
      l.srcDragMoved && l.clickAwayKeptDrawing && l.doneClosedSource,
      'layout: dragging a speaker rectangle moved it; clicking away kept drawing; "Done drawing" returned to the canvas',
    );
    check(l.windows === 2 && l.splitMoved, `layout: ${l.windows} windows on the canvas; dragging the divider changed the split`);
    check(
      l.parts === 2 && l.selectedSecond && l.modes?.join(',') === 'stack,single',
      `layout: split at 5 s into ${l.parts} parts, modes ${l.modes?.join(' then ')}`,
    );
    check(
      red(l.pixelsBefore?.top) && blue(l.pixelsBefore?.bottom),
      `layout: export at 2 s has the red speaker over the blue one (top ${l.pixelsBefore?.top}, bottom ${l.pixelsBefore?.bottom})`,
    );
    check(
      blue(l.pixelsAfter?.top) && blue(l.pixelsAfter?.bottom),
      `layout: export at 7.5 s shows the blue speaker alone (top ${l.pixelsAfter?.top}, bottom ${l.pixelsAfter?.bottom})`,
    );
  } else check(false, 'layout: not run');
}

if (!goldenOnly && !linkOnly) checkTemplates();
if (!goldenOnly && !linkOnly) checkMasks();
if (!goldenOnly && !linkOnly) checkMusic();

if (!goldenOnly) {
  if (report.viewTabs !== undefined)
    check(report.viewTabs === 0, `app: there are no view tabs; the editor is all the app shows (${report.viewTabs} tabs)`);
  const s = report.settings;
  if (s) {
    check(
      s.sections?.join(',') === 'General,Accessibility,Performance,Updates,About' && !!s.cacheText && s.memorySlider === true,
      `settings: opened with Ctrl+, (${s.sections?.join(', ')}); cache "${s.cacheText}"; memory slider ${s.memorySlider}`,
    );
    check(
      s.updatesButtons === 1 &&
        !/Link tools|Presets, looks and safe zones/.test(s.updatesText ?? '') &&
        /Check for updates/.test(s.updatesText ?? ''),
      `settings: Updates has one Check for updates button and no separate lists for the link tools and presets (${s.updatesButtons} button)`,
    );
    check(
      /up to date|Update/.test(s.updatesChecked ?? ''),
      `settings: pressing it checks everything and says what it found ("${(s.updatesChecked ?? '').slice(0, 120)}")`,
    );
    check(!/licen[cs]e/i.test(s.aboutText ?? ''), 'settings: About lists no licence names');
    check(
      s.diagnostics?.lines >= 8 && /^The Clipper \d/.test(s.diagnostics.first) && !s.diagnostics.leaksHome,
      `settings: diagnostics ${s.diagnostics?.lines} lines, no home folder or user name ("${s.diagnostics?.first}")`,
    );
    check(s.shortcutGroups >= 6 && s.closed, `shortcut sheet: opened with ?, ${s.shortcutGroups} groups, closed with Esc`);
  } else check(false, 'settings: not run');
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
