import { describe, expect, it } from 'vitest';
import { migrateProject, ProjectVersionError } from './migrations';
import { createProject } from './project';

describe('migrateProject', () => {
  it('accepts a current project unchanged', () => {
    const project = createProject('Test', new Date('2026-12-05T10:00:00Z'));
    const roundTripped = migrateProject(JSON.parse(JSON.stringify(project)));
    expect(roundTripped).toEqual(project);
  });

  it('rejects files from a newer app', () => {
    const project = { ...createProject(), schemaVersion: 99 };
    expect(() => migrateProject(project)).toThrow(ProjectVersionError);
    expect(() => migrateProject(project)).toThrow(/newer version/);
  });

  it('rejects files without a schema version', () => {
    expect(() => migrateProject({ name: 'x' })).toThrow(/schemaVersion/);
    expect(() => migrateProject([])).toThrow(ProjectVersionError);
    expect(() => migrateProject(null)).toThrow(ProjectVersionError);
  });

  it('upgrades a v1 project, filling the v2 fields with defaults', () => {
    const v1 = {
      ...createProject('Old', new Date('2026-12-05T10:00:00Z')),
      schemaVersion: 1,
      shorts: [
        {
          id: 's1',
          name: 'Short 1',
          canvas: { width: 1080, height: 1920, fps: { num: 30, den: 1 } },
          tracks: [
            {
              id: 'v1',
              kind: 'video',
              name: 'V1',
              items: [
                { id: 'a', type: 'video', start: 0, duration: 1_000_000, mediaId: 'm', sourceIn: 0 },
                { id: 't', type: 'text', start: 0, duration: 1_000_000, content: 'Hook' },
              ],
            },
            {
              id: 'a1',
              kind: 'audio',
              name: 'A1',
              items: [{ id: 'b', type: 'audio', start: 0, duration: 1_000_000, mediaId: 'm', sourceIn: 0 }],
            },
          ],
        },
      ],
    };
    const project = migrateProject(JSON.parse(JSON.stringify(v1)));
    expect(project.schemaVersion).toBe(3);
    const [video, audio] = project.shorts[0]!.tracks;
    expect(video!.transitions).toEqual([]);
    const clip = video!.items[0]!;
    const text = video!.items[1]!;
    const sound = audio!.items[0]!;
    if (clip.type !== 'video' || text.type !== 'text' || sound.type !== 'audio') throw new Error('item types');
    expect(clip).toMatchObject({ speed: 1, freeze: false, layout: null, effects: [], keyframes: {} });
    expect(text.style).toMatchObject({ font: 'Montserrat', weight: 800, size: 96, strokes: [], highlightWords: [] });
    expect(text.style.highlight.color).toBe('#ffd400');
    expect(text.animation).toEqual({ in: null, out: null, loop: null });
    expect(sound).toMatchObject({ volumeDb: 0, pan: 0, fadeIn: 0, fadeOut: 0, denoise: 'off', keyframes: {} });
    expect(sound.duck).toMatchObject({ enabled: false, amountDb: -12 });
  });

  it('rejects invalid content after migration', () => {
    const project = { ...createProject(), shorts: [{ id: '', name: 'bad' }] };
    expect(() => migrateProject(project)).toThrow();
  });
});
