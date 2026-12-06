import { createId } from './ids';
import { CURRENT_PROJECT_SCHEMA_VERSION, type Canvas, type Project, type Short, type Track } from './schema/project';

export interface CanvasPreset {
  id: string;
  label: string;
  width: number;
  height: number;
}

/** SPEC §6.4: 9:16 by default, plus square, 4:5 and landscape. */
export const CANVAS_PRESETS: readonly CanvasPreset[] = [
  { id: '9:16', label: '9:16 Vertical', width: 1080, height: 1920 },
  { id: '1:1', label: '1:1 Square', width: 1080, height: 1080 },
  { id: '4:5', label: '4:5 Portrait', width: 1080, height: 1350 },
  { id: '16:9', label: '16:9 Landscape', width: 1920, height: 1080 },
];

export const DEFAULT_CANVAS: Canvas = { width: 1080, height: 1920, fps: { num: 30, den: 1 }, background: '#000000' };

export const SHORT_COLORS = ['#6e4fff', '#31c48d', '#f5a524', '#f05252', '#3f83f8', '#e74694', '#16bdca'];

export function createTrack(kind: Track['kind'], name: string): Track {
  return { id: createId('trk'), kind, name, locked: false, muted: false, hidden: false, items: [] };
}

export function createShort(name = 'Short 1', canvas: Canvas = DEFAULT_CANVAS, color = SHORT_COLORS[0]!): Short {
  return {
    id: createId('short'),
    name,
    color,
    canvas: { ...canvas, fps: { ...canvas.fps } },
    tracks: [createTrack('video', 'V1'), createTrack('video', 'V2'), createTrack('audio', 'A1'), createTrack('audio', 'A2')],
    markers: [],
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

/** Next free "Short N" name. */
export function nextShortName(project: Project): string {
  const used = new Set(project.shorts.map((s) => s.name));
  for (let i = project.shorts.length + 1; ; i++) {
    const name = `Short ${i}`;
    if (!used.has(name)) return name;
  }
}
