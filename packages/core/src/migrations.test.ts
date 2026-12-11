import { describe, expect, it } from 'vitest';
import { migrateProject, ProjectVersionError } from './migrations';
import { createProject, createShort } from './project';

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
    expect(project.schemaVersion).toBe(8);
    const [video, audio] = project.shorts[0]!.tracks;
    expect(video!.transitions).toEqual([]);
    const clip = video!.items[0]!;
    const text = video!.items[1]!;
    const sound = audio!.items[0]!;
    if (clip.type !== 'video' || text.type !== 'text' || sound.type !== 'audio') throw new Error('item types');
    expect(clip).toMatchObject({ speed: 1, freeze: false, layout: null, effects: [], keyframes: {} });
    expect(clip.slotId).toBeUndefined();
    expect(text.card).toBeNull();
    expect(text.style).toMatchObject({ font: 'Montserrat', weight: 800, size: 96, strokes: [], highlightWords: [] });
    expect(text.style.highlight.color).toBe('#ffd400');
    expect(text.animation).toEqual({ in: null, out: null, loop: null });
    expect(sound).toMatchObject({ volumeDb: 0, pan: 0, fadeIn: 0, fadeOut: 0, keyframes: {} });
    expect(sound.duck).toMatchObject({ enabled: false, amountDb: -12 });
  });

  it('upgrades a v3 project: slots, cards and template refs are optional', () => {
    const v3 = {
      ...createProject('Layouts', new Date('2026-12-05T10:00:00Z')),
      schemaVersion: 3,
      shorts: [
        {
          id: 's1',
          name: 'Short 1',
          canvas: { width: 1080, height: 1920, fps: { num: 30, den: 1 } },
          tracks: [
            { id: 'v1', kind: 'video', name: 'V1', items: [{ id: 't', type: 'text', start: 0, duration: 1_000_000, content: 'Hi' }] },
          ],
        },
      ],
    };
    const project = migrateProject(JSON.parse(JSON.stringify(v3)));
    expect(project.schemaVersion).toBe(8);
    const short = project.shorts[0]!;
    expect(short.templateRef).toBeUndefined();
    expect(short.profileRef).toBeUndefined();
    const item = short.tracks[0]!.items[0]!;
    if (item.type !== 'text') throw new Error('item type');
    expect(item.card).toBeNull();
    expect(item.slotId).toBeUndefined();
  });

  it('rejects invalid content after migration', () => {
    const project = { ...createProject(), shorts: [{ id: '', name: 'bad' }] };
    expect(() => migrateProject(project)).toThrow();
  });

  it('turns noise reduction and the old single grade of a v7 file into effects', () => {
    const clip = { id: 'a1', start: 0, duration: 1_000_000, mediaId: 'm1', sourceIn: 0 };
    const v7 = {
      ...JSON.parse(JSON.stringify(createProject('Old'))),
      schemaVersion: 7,
    };
    v7.shorts = [
      {
        ...JSON.parse(JSON.stringify(createShort('One'))),
        tracks: [
          {
            id: 't1',
            kind: 'video',
            name: 'Video',
            items: [
              {
                ...clip,
                id: 'v1',
                type: 'video',
                effects: [
                  { id: 'g', type: 'grade', params: { exposure: 0.5, curveRgb: '0,0 1,0.8', saturation: 0, lutData: '', lutAmount: 1 } },
                  { id: 'b', type: 'blur', params: {} },
                ],
                keyframes: { 'effects.g.liftL': [{ t: 0, v: 0.2 }] },
              },
            ],
          },
          { id: 't2', kind: 'audio', name: 'Audio', items: [{ ...clip, type: 'audio', denoise: 'strong' }] },
        ],
      },
    ];
    const items = migrateProject(v7).shorts[0]!.tracks.map((t) => t.items[0]!);
    const picture = items[0]!;
    const sound = items[1]!;
    if (picture.type === 'audio' || sound.type !== 'audio') throw new Error('wrong items');
    expect(picture.effects.map((e) => e.type)).toEqual(['colour-correction', 'colour-wheels', 'colour-curves', 'blur']);
    expect(picture.effects[0]!.params).toMatchObject({ exposure: 0.5 });
    const wheels = picture.effects[1]!.id;
    expect(Object.keys(picture.keyframes)).toEqual([`effects.${wheels}.liftL`]);
    expect(sound.effects).toMatchObject([{ type: 'noise-reduction', enabled: true, params: { level: 'strong' } }]);
    expect('denoise' in sound).toBe(false);
  });
});
