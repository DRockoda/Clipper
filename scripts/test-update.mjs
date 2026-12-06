#!/usr/bin/env node
/**
 * End-to-end auto-update test without GitHub:
 *
 *   1. builds the installer for the current version (vA) and for vA+1 (vB, via extraMetadata)
 *   2. silently installs vA for the current user
 *   3. serves the vB build from a local HTTP server (same files a GitHub release would hold)
 *   4. starts the installed app with CLIPPER_UPDATE_URL pointing at that server
 *   5. waits for the background download, closes the app normally (which installs the update)
 *   6. checks the installed exe is now vB, then uninstalls (unless --keep)
 *
 *   node scripts/test-update.mjs [--no-build] [--keep]
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const desktop = join(root, 'apps/desktop');
const args = process.argv.slice(2);
const versionA = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8')).version;
const [maj, min, patch] = versionA.split('.').map(Number);
const versionB = `${maj}.${min}.${patch + 1}`;
const localAppData = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData/Local');
let installDir = findInstallDir();
const exeIn = (dir) => join(dir ?? '', 'The Clipper.exe');
const pendingDir = join(localAppData, 'the-clipper-updater', 'pending');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (msg) => console.log(`\n▶ ${msg}`);

function run(cmd, cmdArgs, cwd = root) {
  const r = spawnSync(cmd, cmdArgs, { cwd, stdio: 'inherit', shell: true });
  if (r.status !== 0) throw new Error(`${cmd} ${cmdArgs.join(' ')} failed (${r.status})`);
}

/** Where Windows says The Clipper is installed (per-user uninstall entry), or null. */
function findInstallDir() {
  const out = execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      "Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'The Clipper*' } | Select-Object -First 1 -ExpandProperty DisplayIcon",
    ],
    { encoding: 'utf8' },
  ).trim();
  // DisplayIcon is "<install dir>/The Clipper.exe,0" (electron-builder writes no InstallLocation).
  return out ? dirname(out.replace(/,\d+$/, '').replace(/^"|"$/g, '')) : null;
}

function exeVersion(path) {
  if (!existsSync(path)) return null;
  const out = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item -LiteralPath '${path}').VersionInfo.ProductVersion`], {
    encoding: 'utf8',
  });
  // Windows reports four parts (0.0.1.0).
  return out.trim().split('.').slice(0, 3).join('.');
}

async function waitFor(what, fn, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await fn()) return;
    await sleep(1000);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

if (installDir) {
  console.error(`The Clipper is already installed at ${installDir}. Uninstall it first; this test won't touch an existing install.`);
  process.exit(1);
}

const builder = ['electron-builder', '--win', '--config', 'electron-builder.config.cjs', '--publish', 'never'];
if (!args.includes('--no-build')) {
  step(`Building v${versionA} and v${versionB}`);
  run('npx', ['electron-vite', 'build'], desktop);
  run('npx', builder, desktop);
  run('npx', [...builder, `-c.extraMetadata.version=${versionB}`, '-c.directories.output=release/update-test'], desktop);
}
const setupA = join(desktop, 'release', versionA, `TheClipper-Setup-${versionA}.exe`);
const feedDir = join(desktop, 'release', 'update-test');
if (!existsSync(setupA) || !existsSync(join(feedDir, 'latest.yml'))) throw new Error('Installers missing; run without --no-build.');

let server;
let app;
let ok = false;
try {
  step(`Installing v${versionA} silently`);
  spawnSync(setupA, ['/S'], { stdio: 'inherit' });
  await waitFor('install', () => (installDir = findInstallDir()) !== null && exeVersion(exeIn(installDir)) === versionA, 120_000);
  const installedExe = exeIn(installDir);
  console.log(`  installed ${installedExe} (${exeVersion(installedExe)})`);

  step('Serving the update feed');
  server = createServer((req, res) => {
    const file = join(feedDir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!file.startsWith(feedDir) || !existsSync(file) || statSync(file).isDirectory()) {
      res.writeHead(404).end();
      return;
    }
    console.log(`  GET ${req.url}`);
    res.writeHead(200, { 'Content-Length': statSync(file).size });
    createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const feedUrl = `http://127.0.0.1:${server.address().port}/`;
  console.log(`  ${feedUrl}`);

  step(`Starting the installed app (update check after ~5 s)`);
  app = spawn(installedExe, [], { env: { ...process.env, CLIPPER_UPDATE_URL: feedUrl }, stdio: 'ignore' });
  await waitFor(
    'the update download',
    () => existsSync(pendingDir) && readdirSync(pendingDir).some((f) => f.includes(versionB) && f.endsWith('.exe')),
    180_000,
  );
  console.log('  update downloaded');
  await sleep(3000);

  step('Closing the app normally (installs the pending update)');
  spawnSync('taskkill', ['/PID', String(app.pid)]);
  await waitFor(`installed version ${versionB}`, () => exeVersion(exeIn(installDir)) === versionB, 180_000);
  console.log(`  ✔ installed exe is now v${exeVersion(exeIn(installDir))}`);
  ok = true;
} catch (e) {
  console.error(`\n✖ ${e.message}`);
  process.exitCode = 1;
} finally {
  server?.close();
  if (app && app.exitCode === null) spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F']);
  if (!args.includes('--keep') && installDir) {
    step('Uninstalling the test install');
    await sleep(2000);
    const uninstaller = join(installDir, 'Uninstall The Clipper.exe');
    if (existsSync(uninstaller)) {
      spawnSync(uninstaller, ['/currentuser', '/S'], { stdio: 'inherit' });
      await waitFor('uninstall', () => !existsSync(exeIn(installDir)), 60_000).catch(() => console.warn('  uninstall still running'));
    }
    console.log(existsSync(exeIn(installDir)) ? '  still installed' : '  removed');
  }
  console.log(ok ? '\nAuto-update test passed.' : '\nAuto-update test failed.');
}
