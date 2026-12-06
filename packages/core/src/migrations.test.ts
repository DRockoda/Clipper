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

  it('rejects invalid content after migration', () => {
    const project = { ...createProject(), shorts: [{ id: '', name: 'bad' }] };
    expect(() => migrateProject(project)).toThrow();
  });
});
