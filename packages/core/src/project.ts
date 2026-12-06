import { createId } from './ids';
import { CURRENT_PROJECT_SCHEMA_VERSION, type Project, type Short } from './schema/project';

export const DEFAULT_CANVAS = { width: 1080, height: 1920, fps: { num: 30, den: 1 } } as const;

export function createShort(name = 'Short 1'): Short {
  return {
    id: createId('short'),
    name,
    canvas: { ...DEFAULT_CANVAS, fps: { ...DEFAULT_CANVAS.fps }, background: '#000000' },
    tracks: [
      { id: createId('trk'), kind: 'video', name: 'V1', locked: false, muted: false, hidden: false, items: [] },
      { id: createId('trk'), kind: 'audio', name: 'A1', locked: false, muted: false, hidden: false, items: [] },
    ],
  };
}

export function createProject(name = 'Untitled project', now = new Date()): Project {
  const iso = now.toISOString();
  return {
    schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
    id: createId('proj'),
    name,
    createdAt: iso,
    updatedAt: iso,
    media: [],
    shorts: [createShort()],
  };
}
