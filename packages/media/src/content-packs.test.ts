import { buildLibrary, ContentManifestSchema, effectDef, validatePack } from '@clipper/core';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('the packs in this repo', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const packsDir = join(root, 'content', 'packs');
  const manifest = ContentManifestSchema.parse(JSON.parse(readFileSync(join(root, 'content', 'content-manifest.json'), 'utf8')));
  const files = readdirSync(packsDir).filter((f) => f.endsWith('.json'));

  it('are built from their sources (run `npm run content`)', () => {
    const r = spawnSync(process.execPath, [join(root, 'scripts', 'build-content.mjs'), '--check'], { encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it('match the manifest and validate fully', () => {
    expect(manifest.packs.map((e) => `${e.id}.json`).sort()).toEqual(files.sort());
    for (const entry of manifest.packs) {
      const bytes = readFileSync(join(packsDir, `${entry.id}.json`));
      expect(bytes.length).toBe(entry.size);
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(entry.sha256);
      const p = validatePack(JSON.parse(bytes.toString('utf8')));
      expect([p.id, p.version, p.minAppVersion]).toEqual([entry.id, entry.version, entry.minAppVersion]);
      expect(new URL(entry.url, 'https://example.com/content/content-manifest.json').origin).toBe('https://example.com');
    }
  });

  it('only use effects and parameters that exist, and keep regions inside the frame', () => {
    for (const file of files) {
      const p = validatePack(JSON.parse(readFileSync(join(packsDir, file), 'utf8')));
      for (const preset of p.effectPresets) {
        for (const e of preset.effects) {
          const def = effectDef(e.type);
          expect(def, `${preset.id}: ${e.type}`).toBeDefined();
          for (const key of Object.keys(e.params))
            expect(
              def!.params.map((x) => x.key),
              `${preset.id}: ${e.type}.${key}`,
            ).toContain(key);
        }
      }
      for (const zone of p.safeZones) {
        for (const r of zone.regions) {
          expect(r.x + r.w, `${zone.id}: ${r.label}`).toBeLessThanOrEqual(1.0001);
          expect(r.y + r.h, `${zone.id}: ${r.label}`).toBeLessThanOrEqual(1.0001);
        }
      }
      const lib = buildLibrary([p], { hasEffect: (t) => !!effectDef(t) });
      expect(lib.problems).toEqual([]);
    }
  });
});
