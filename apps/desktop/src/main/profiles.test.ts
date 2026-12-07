import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newProfile, ProfileSchema } from '@clipper/core';
import { ProfileStore, safeAssetName } from './profiles';
import { readUserTemplateFile, UserTemplateStore } from './user-templates';
import { writeZip } from './zip';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'clipper-profiles-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function fixture(name: string, text: string): string {
  const file = join(dir, name);
  writeFileSync(file, text);
  return file;
}

describe('ProfileStore', () => {
  it('creates, lists, saves and removes profiles', () => {
    const store = new ProfileStore(join(dir, 'profiles'));
    expect(store.list()).toEqual([]);
    const a = store.create('Gaming channel');
    const b = store.create('Gaming channel');
    expect(a.id).toBe('gaming-channel');
    expect(b.id).not.toBe(a.id);
    expect(store.list().map((p) => p.name)).toEqual(['Gaming channel', 'Gaming channel']);
    store.save({ ...a, brandColors: ['#ff0000'] });
    expect(store.get(a.id)!.brandColors).toEqual(['#ff0000']);
    store.remove(a.id);
    expect(store.get(a.id)).toBeNull();
  });

  it('skips files that do not read instead of failing', () => {
    const warnings: string[] = [];
    const store = new ProfileStore(join(dir, 'profiles'), (m) => warnings.push(m));
    store.create('Good');
    mkdirSync(join(dir, 'profiles', 'broken'), { recursive: true });
    writeFileSync(join(dir, 'profiles', 'broken', 'profile.json'), '{ nope');
    expect(store.list().map((p) => p.id)).toEqual(['good']);
    expect(warnings.length).toBe(1);
  });

  it('copies assets in under a safe, unique name and prunes unused ones', () => {
    const store = new ProfileStore(join(dir, 'profiles'));
    const p = store.create('Brand');
    const rel1 = store.addAsset(p.id, fixture('logo.png', 'one'));
    const rel2 = store.addAsset(p.id, fixture('logo.png', 'two'));
    expect(rel1).toBe('assets/logo.png');
    expect(rel2).toBe('assets/logo-2.png');
    store.save({ ...p, logo: { file: rel1 } });
    store.prune(p.id);
    expect(existsSync(store.assetPath(p.id, rel1))).toBe(true);
    expect(existsSync(store.assetPath(p.id, rel2))).toBe(false);
    expect(() => store.assetPath(p.id, '../profile.json')).toThrow();
    expect(() => store.assetPath('..', 'assets/x')).toThrow();
    expect(safeAssetName('my:file?.mp4')).toBe('my_file_.mp4');
  });

  it('shares a profile as a .clipprofile and installs it elsewhere unchanged', () => {
    const mine = new ProfileStore(join(dir, 'mine'));
    const p = mine.create('My channel');
    const logo = mine.addAsset(p.id, fixture('logo.png', 'LOGO-BYTES'));
    const intro = mine.addAsset(p.id, fixture('intro.mp4', 'INTRO-BYTES'.repeat(1000)));
    const saved = mine.save({
      ...p,
      aspect: '9:16',
      brandColors: ['#112233', '#445566'],
      slotDefaults: { name: 'Alex', handle: '@alex', verified: true },
      templateDefaults: { 'tweet-over-video': { theme: 'light' } },
      logo: { file: logo, position: 'top-left', size: 0.2, opacity: 0.7, margin: 30 },
      intro: { file: intro },
      defaultTransition: { type: 'cross-dissolve', duration: 400_000 },
      safeZoneId: 'tiktok',
      exportPresetId: 'tiktok',
    });
    const zip = mine.pack(p.id);

    const friend = new ProfileStore(join(dir, 'friend'));
    const installed = friend.unpack(zip);
    expect(installed).toEqual(saved); // identical profile
    expect(readFileSync(friend.assetPath(installed.id, installed.logo!.file), 'utf8')).toBe('LOGO-BYTES');
    expect(readFileSync(friend.assetPath(installed.id, installed.intro!.file), 'utf8')).toBe('INTRO-BYTES'.repeat(1000));
    // Installing it again doesn't overwrite: it becomes a second profile.
    const again = friend.unpack(zip);
    expect(again.id).not.toBe(installed.id);
    expect(friend.list().length).toBe(2);
  });

  it('refuses profile files that are not profiles, incomplete, or from a newer app', () => {
    const store = new ProfileStore(join(dir, 'profiles'));
    expect(() => store.unpack(writeZip([{ name: 'x.txt', data: Buffer.from('x') }]))).toThrow(/profile.json is missing/);
    const p = { ...newProfile('X', 'x'), logo: { file: 'assets/logo.png' } };
    expect(() => store.unpack(writeZip([{ name: 'profile.json', data: Buffer.from(JSON.stringify(ProfileSchema.parse(p))) }]))).toThrow(
      /incomplete/,
    );
    const newer = { ...newProfile('X', 'x'), schemaVersion: 9 };
    expect(() => store.unpack(writeZip([{ name: 'profile.json', data: Buffer.from(JSON.stringify(newer)) }]))).toThrow(/newer version/);
    expect(() => store.unpack(Buffer.from('not a zip'))).toThrow();
  });

  it('duplicates a profile with its files', () => {
    const store = new ProfileStore(join(dir, 'profiles'));
    const p = store.create('Original');
    const rel = store.addAsset(p.id, fixture('m.mp3', 'music'));
    store.save({ ...p, music: { file: rel } });
    const copy = store.duplicate(p.id);
    expect(copy.name).toBe('Original copy');
    expect(readFileSync(store.assetPath(copy.id, rel), 'utf8')).toBe('music');
  });
});

describe('UserTemplateStore', () => {
  const template = {
    id: 'mine',
    name: 'Mine',
    category: 'custom',
    timing: { mode: 'fixed', duration: 5_000_000 },
    short: { id: 's', name: 'Mine', canvas: { width: 1080, height: 1920, fps: { num: 30, den: 1 } }, tracks: [] },
    slots: [],
  };

  it('saves, lists and removes templates', () => {
    const store = new UserTemplateStore(join(dir, 'templates'));
    expect(store.list()).toEqual([]);
    store.save(template);
    expect(store.list().map((t) => t.id)).toEqual(['mine']);
    store.remove('mine');
    expect(store.list()).toEqual([]);
  });

  it('reads the current file version and rejects newer or broken ones', () => {
    const store = new UserTemplateStore(join(dir, 'templates'));
    store.save(template);
    const file = JSON.parse(readFileSync(join(dir, 'templates', 'mine.json'), 'utf8'));
    expect(readUserTemplateFile(file).id).toBe('mine');
    expect(() => readUserTemplateFile({ ...file, schemaVersion: 7 })).toThrow(/newer version/);
    expect(() => readUserTemplateFile({ template })).toThrow(/schemaVersion/);
    writeFileSync(join(dir, 'templates', 'junk.json'), '{ nope');
    expect(store.list().length).toBe(1);
  });
});
