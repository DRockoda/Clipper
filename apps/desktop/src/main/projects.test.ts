import { createProject, type MediaAsset, type Project } from '@clipper/core';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Autosaver, readProjectFile, RecentProjects, withProjectExtension, writeProjectFile } from './projects';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'clipper-projects-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const asset = (id: string, path: string): MediaAsset => ({
  id,
  kind: 'video',
  name: id,
  origin: { type: 'file', path },
  fingerprint: id,
  durationMicros: 1_000_000,
  width: 1920,
  height: 1080,
  hasVideo: true,
  hasAudio: true,
});

async function projectWithMedia(): Promise<Project> {
  await mkdir(join(dir, 'show', 'media'), { recursive: true });
  const mediaPath = join(dir, 'show', 'media', 'ep1.mp4');
  await writeFile(mediaPath, 'x');
  return { ...createProject('Ep 1'), media: [asset('m1', mediaPath)] };
}

describe('project files', () => {
  it('round-trips and stores media paths relative to the project', async () => {
    const project = await projectWithMedia();
    const file = join(dir, 'show', 'Ep 1.clipper');
    await writeProjectFile(file, project);
    const saved = JSON.parse(await readFile(file, 'utf8')) as Project;
    expect(saved.media[0]!.origin).toMatchObject({ relPath: 'media/ep1.mp4' });
    const loaded = await readProjectFile(file);
    expect(loaded.missingMediaIds).toEqual([]);
    expect(loaded.project.shorts).toHaveLength(1);
    // No temp files left behind.
    expect((await readdir(join(dir, 'show'))).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('relinks media when the whole project folder moves', async () => {
    const project = await projectWithMedia();
    await writeProjectFile(join(dir, 'show', 'p.clipper'), project);
    await mkdir(join(dir, 'moved'));
    const { rename } = await import('node:fs/promises');
    await rename(join(dir, 'show'), join(dir, 'moved', 'show'));
    const loaded = await readProjectFile(join(dir, 'moved', 'show', 'p.clipper'));
    expect(loaded.missingMediaIds).toEqual([]);
    const origin = loaded.project.media[0]!.origin;
    expect(origin.type === 'file' && origin.path).toBe(join(dir, 'moved', 'show', 'media', 'ep1.mp4'));
  });

  it('reports media that cannot be found', async () => {
    const project = { ...(await projectWithMedia()), media: [asset('gone', join(dir, 'nowhere.mp4'))] };
    await writeProjectFile(join(dir, 'p.clipper'), project);
    expect((await readProjectFile(join(dir, 'p.clipper'))).missingMediaIds).toEqual(['gone']);
  });

  it('refuses files from a newer app version and invalid documents', async () => {
    await writeFile(join(dir, 'new.clipper'), JSON.stringify({ ...createProject(), schemaVersion: 99 }));
    await expect(readProjectFile(join(dir, 'new.clipper'))).rejects.toThrow(/newer version/);
    await expect(writeProjectFile(join(dir, 'bad.clipper'), { ...createProject(), id: '' })).rejects.toThrow();
    expect(existsSync(join(dir, 'bad.clipper'))).toBe(false);
  });

  it('adds the extension once', () => {
    expect(withProjectExtension('C:/a/b')).toBe('C:/a/b.clipper');
    expect(withProjectExtension('C:/a/b.CLIPPER')).toBe('C:/a/b.CLIPPER');
  });
});

describe('recent projects', () => {
  it('keeps the newest first, de-duplicates, caps at 10 and flags missing files', async () => {
    const recents = new RecentProjects(join(dir, 'recent.json'));
    expect(await recents.list()).toEqual([]);
    for (let i = 0; i < 12; i++) await recents.add(join(dir, `p${i}.clipper`), `p${i}`, new Date(2026, 0, 1, 0, i));
    await recents.add(join(dir, 'P3.clipper'), 'p3');
    const list = await recents.list();
    expect(list).toHaveLength(10);
    expect(list[0]!.name).toBe('p3');
    expect(list.filter((r) => r.name === 'p3')).toHaveLength(1);
    expect(list.every((r) => r.missing)).toBe(true);
    expect(await recents.has(join(dir, 'p11.clipper'))).toBe(true);
    await recents.remove(join(dir, 'p11.clipper'));
    expect(await recents.has(join(dir, 'p11.clipper'))).toBe(false);
  });

  it('keeps removed projects in a bin that can restore or purge them, and saving again takes one out of it', async () => {
    const recents = new RecentProjects(join(dir, 'bin.json'));
    const [a, b, c] = ['a', 'b', 'c'].map((n) => join(dir, `${n}.clipper`)) as [string, string, string];
    for (const [i, p] of [a, b, c].entries()) await recents.add(p, `p${i}`, new Date(2026, 0, 1, 0, i));
    await recents.remove(a);
    await recents.remove(b);
    let list = await recents.list();
    expect(
      list
        .filter((r) => r.removedAt)
        .map((r) => r.path)
        .sort(),
    ).toEqual([a, b]);
    expect(list.filter((r) => !r.removedAt).map((r) => r.path)).toEqual([c]);
    // Restoring brings one back; purging forgets the other and reports its path (only binned ones can be purged).
    await recents.restore([a]);
    expect(await recents.purge([a, c, b])).toEqual([b]);
    list = await recents.list();
    expect(list.map((r) => r.path).sort()).toEqual([a, c]);
    expect(list.every((r) => !r.removedAt)).toBe(true);
    // A project saved again while in the bin leaves it.
    await recents.remove(c);
    await recents.add(c, 'p2');
    expect((await recents.list()).find((r) => r.path === c)?.removedAt).toBeUndefined();
  });
});

describe('autosave and recovery', () => {
  it('offers unsaved snapshots until they are saved or discarded', async () => {
    const autosave = new Autosaver(join(dir, 'autosave'));
    expect(await autosave.recoverable()).toEqual([]);
    const project = createProject('Draft');
    await autosave.snapshot(project, null, new Date('2026-01-01T10:00:00Z'));
    const renamed = { ...project, name: 'Draft 2' };
    await autosave.snapshot(renamed, null, new Date('2026-01-01T10:00:30Z'));

    const offers = await autosave.recoverable();
    expect(offers).toEqual([{ projectId: project.id, name: 'Draft 2', filePath: null, savedAt: '2026-01-01T10:00:30.000Z' }]);
    const { loaded } = await autosave.load(project.id);
    expect(loaded.project.name).toBe('Draft 2');

    await autosave.markClean(project.id, join(dir, 'Draft.clipper'));
    expect(await autosave.recoverable()).toEqual([]);
  });

  it('keeps the newest 20 snapshots', async () => {
    const autosave = new Autosaver(join(dir, 'autosave'));
    const project = createProject();
    for (let i = 0; i < 25; i++) await autosave.snapshot(project, null, new Date(Date.UTC(2026, 0, 1, 0, 0, i)));
    const files = (await readdir(join(dir, 'autosave', project.id))).filter((f) => f.endsWith('.clipper'));
    expect(files).toHaveLength(20);
    expect(files.sort()[0]).toContain('00-00-05');
  });
});
