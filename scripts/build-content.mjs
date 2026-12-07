/**
 * Builds the content packs (SPEC §9.4) from content/src/<pack>/pack.json:
 * - builds generated packs (pack.mjs, the templates) and inlines each look's .cube file, writes content/packs/<id>.json (one file per pack),
 * - writes content/content-manifest.json with each pack's version, size and SHA-256.
 *
 * content/packs ships inside the installer as the built-in packs, and the manifest on the main
 * branch is what installed apps check once a day. To update a pack: edit its source, raise its
 * "version", run `npm run content`, commit and push. `npm test` fails if the built files are stale.
 *
 * Usage: node scripts/build-content.mjs [--check]   (--check: fail instead of writing)
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = join(root, 'content', 'src');
const outDir = join(root, 'content', 'packs');
const check = process.argv.includes('--check');

const outputs = new Map();
const entries = [];
for (const name of readdirSync(srcDir).sort()) {
  // A pack is written as pack.json, or as pack.mjs when it is generated (the templates).
  const file = join(srcDir, name, 'pack.json');
  const script = join(srcDir, name, 'pack.mjs');
  if (!existsSync(file) && !existsSync(script)) continue;
  const pack = existsSync(file)
    ? JSON.parse(readFileSync(file, 'utf8'))
    : structuredClone((await import(pathToFileURL(script).href)).default);
  if (pack.id !== name) throw new Error(`${file}: id "${pack.id}" should match its folder "${name}"`);
  pack.looks = (pack.looks ?? []).map(({ file: cubeFile, ...look }) => ({
    ...look,
    cube: readFileSync(join(srcDir, name, cubeFile), 'utf8').replace(/\r\n/g, '\n'),
  }));
  const text = `${JSON.stringify(pack)}\n`;
  const bytes = Buffer.from(text, 'utf8');
  outputs.set(join(outDir, `${pack.id}.json`), text);
  entries.push({
    id: pack.id,
    name: pack.name,
    version: pack.version,
    minAppVersion: pack.minAppVersion ?? '0.0.0',
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    url: `packs/${pack.id}.json`,
  });
}
outputs.set(join(root, 'content', 'content-manifest.json'), `${JSON.stringify({ format: 1, packs: entries }, null, 2)}\n`);

let stale = 0;
for (const [path, text] of outputs) {
  const same = existsSync(path) && readFileSync(path, 'utf8') === text;
  if (same) continue;
  stale++;
  if (check) {
    console.error(`stale: ${path}`);
    continue;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  console.log(`wrote ${path}`);
}
if (check && stale) {
  console.error('Content packs are out of date: run `npm run content`.');
  process.exit(1);
}
if (!stale) console.log('Content packs are up to date.');
