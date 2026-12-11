import { shortDuration, shortRange, type Project } from '@clipper/core';
import type { MediaRuntime } from './editor';

/**
 * The picture of a project on the home screen: one frame of its first short that has something in it, kept with the list of
 * recent projects. It is made after saving and on closing, and a project without one just shows a coloured tile.
 */

const HEIGHT = 360;

export async function saveThumbnail(project: Project, path: string, media: Record<string, MediaRuntime>): Promise<boolean> {
  const short = project.shorts.find((s) => shortDuration(s) > 0);
  if (!short) return false;
  try {
    const [{ renderStill }, { exportResolver }] = await Promise.all([import('../engine/short-exporter'), import('../engine/source-short')]);
    const range = shortRange(short);
    const time = range.start + Math.min(1_000_000, Math.floor((range.end - range.start) / 3));
    const width = Math.max(2, Math.round((HEIGHT * short.canvas.width) / short.canvas.height / 2) * 2);
    const png = await renderStill(short, exportResolver(media), { width, height: HEIGHT }, time);
    const picture = await createImageBitmap(new Blob([png]));
    const canvas = new OffscreenCanvas(picture.width, picture.height);
    canvas.getContext('2d')!.drawImage(picture, 0, 0);
    const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.72 });
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error ?? new Error('read failed'));
      reader.readAsDataURL(jpeg);
    });
    await window.clipper.project.setThumbnail(path, url);
    return true;
  } catch (error) {
    // A missing picture is no reason to bother the user.
    console.warn('project thumbnail failed', error);
    return false;
  }
}
