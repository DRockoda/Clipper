import { extname } from 'node:path';

/** File types offered in the import dialog and accepted from project files. */
export const MEDIA_EXTENSIONS = [
  'mp4',
  'mov',
  'mkv',
  'webm',
  'avi',
  'wmv',
  'flv',
  'm4v',
  'mpg',
  'mpeg',
  'ts',
  'mts',
  'm2ts',
  '3gp',
  'ogv',
  'mxf',
  'mp3',
  'wav',
  'aac',
  'm4a',
  'flac',
  'ogg',
  'opus',
  'wma',
  'aiff',
  'aif',
  'ac3',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'bmp',
  'tif',
  'tiff',
];

const SET = new Set(MEDIA_EXTENSIONS);

export function isMediaPath(path: string): boolean {
  return SET.has(extname(path).slice(1).toLowerCase());
}
